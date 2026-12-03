import * as Comlink from "comlink";
import {
  SOURCE_ID,
  type BentoPeriodReport,
  type EntityType,
  type ExplorerPageResult,
  type ExportOptions,
  type MergedGroupSample,
  type NowPlayingTrack,
  type OlapFilter,
  type OverviewStats,
  type PeriodPreset,
  type RankedEntity,
  type SortBasis,
  type SyncProgressEvent,
  type SyncStateRow,
  type TimelineBucket,
  type UserNormalizationRule,
} from "@/core/domain/ledger";
import { getLocalDateParts } from "@/core/i18n/format";
import { parseImportedTextFile } from "@/core/ingestion/file-importer";
import {
  fetchLovedTracks,
  LastFmApiError,
  syncRecentTracks,
} from "@/core/ingestion/lastfm-client";
import { syncListenBrainzListens } from "@/core/ingestion/listenbrainz-client";
import { ColumnarIndex } from "@/core/olap/columnar-engine";
import {
  clearProfileData,
  recomputeCanonicalKeys,
  saveLovedTracks,
  sharedDb,
  upsertPlayBatch,
} from "@/core/storage/db";
import { buildCsvTsv } from "@/core/exporters/csv-tsv";
import {
  buildJsonExport,
  buildListenBrainzJsonl,
  buildNdjson,
} from "@/core/exporters/json-listenbrainz";
import { buildParquetBytes } from "@/core/exporters/parquet";
import { buildSqliteBytes, buildXlsxBytes } from "@/core/exporters/xlsx-sqlite";
import {
  buildM3u8Playlist,
  buildMarkdownReport,
  buildXspfPlaylist,
} from "@/core/exporters/markdown-playlist";
import {
  buildBackupJson,
  gunzipToString,
  gzipString,
  restoreBackupJson,
} from "@/core/exporters/backup-gz";

let activeProfileId: string | null = null;
let activeIndex: ColumnarIndex | null = null;
let syncAbort: AbortController | null = null;

async function rebuildIndex(profileId: string): Promise<{
  syncState?: SyncStateRow;
  hasData: boolean;
  years: number[];
}> {
  const [plays, loved, syncState] = await Promise.all([
    sharedDb.plays.where("profileId").equals(profileId).toArray(),
    sharedDb.lovedTracks.where("profileId").equals(profileId).toArray(),
    sharedDb.syncStates.get(profileId),
  ]);

  const uniqueTrackIds = Array.from(new Set(plays.map((p) => p.trackId)));
  const tracks =
    uniqueTrackIds.length > 0
      ? (await sharedDb.tracks.bulkGet(uniqueTrackIds)).filter((t): t is NonNullable<typeof t> => Boolean(t))
      : [];

  activeProfileId = profileId;
  activeIndex = ColumnarIndex.fromRows(plays, tracks, loved);

  const yearSet = new Set<number>();
  for (let i = 0; i < activeIndex.length; i++) {
    const u = activeIndex.uts[i]!;
    if (u > 0) yearSet.add(getLocalDateParts(u, "UTC").year);
  }
  const years = Array.from(yearSet).sort((a, b) => b - a);

  return {
    syncState,
    hasData: plays.length > 0,
    years,
  };
}

function requireIndex(profileId: string): ColumnarIndex {
  if (!activeIndex || activeProfileId !== profileId) {
    throw new Error(`Profile "${profileId}" is not loaded in worker memory`);
  }
  return activeIndex;
}

const workerApi = {
  async loadProfileFromDb(profileId: string) {
    return rebuildIndex(profileId);
  },

  pauseSync() {
    syncAbort?.abort();
    syncAbort = null;
  },

  async startLastFmSync(
    params: {
      username: string;
      accessPin?: string;
      sessionKey?: string;
      mode: "full" | "delta" | "resume";
      dupWindowSec: number;
      totalReported?: number;
      registeredUts?: number;
      avatarUrl?: string;
      isPro?: boolean;
    },
    onProgress: (ev: SyncProgressEvent) => void,
  ): Promise<{
    nowPlaying?: NowPlayingTrack;
    hasData: boolean;
    years: number[];
    syncState?: SyncStateRow;
  }> {
    syncAbort?.abort();
    syncAbort = new AbortController();
    const signal = syncAbort.signal;
    const profileId = `lastfm:${params.username.toLowerCase()}`;
    const rules = await sharedDb.userRules.toArray();
    const prevState = await sharedDb.syncStates.get(profileId);

    const nowUts = Math.floor(Date.now() / 1000);
    const isDelta = params.mode === "delta" && (prevState?.lastSyncedUts ?? 0) > 0;
    const isResume =
      params.mode === "resume" &&
      prevState &&
      !prevState.completedFullSync &&
      (prevState.nextPageToFetch ?? 1) > 1;

    const toUts = isResume && prevState?.lastAnchorToUts ? prevState.lastAnchorToUts : nowUts;
    const fromUts = isDelta ? prevState!.lastSyncedUts + 1 : undefined;
    const startPage = isResume ? (prevState?.nextPageToFetch ?? 1) : 1;

    let fetchedPlays = 0;
    let totalPagesKnown = prevState?.totalPagesLastRun ?? 1;
    let maxUtsSeen = prevState?.lastSyncedUts ?? 0;
    let minUtsSeen = prevState?.oldestSyncedUts ?? Number.MAX_SAFE_INTEGER;
    const tStart = performance.now();

    try {
      // 1. Sync loved tracks first (small, typically 1-3 pages)
      onProgress({
        phase: "loved",
        fetchedPages: 0,
        totalPages: totalPagesKnown,
        fetchedPlays: 0,
        totalReported: params.totalReported ?? 0,
        reqPerSec: 0,
        etaSeconds: 0,
      });

      const loved = await fetchLovedTracks(params.username, {
        accessPin: params.accessPin,
        sessionKey: params.sessionKey,
        signal,
      });
      await saveLovedTracks(sharedDb, profileId, loved, rules);

      // 2. Sync scrobble pages
      let pagesDone = startPage - 1;
      const syncResult = await syncRecentTracks({
        username: params.username,
        accessPin: params.accessPin,
        sessionKey: params.sessionKey,
        fromUts,
        toUts,
        startPage,
        signal,
        onBatch: async (page, totalPages, items) => {
          totalPagesKnown = Math.max(1, totalPages);
          pagesDone++;
          fetchedPlays += items.length;

          for (const it of items) {
            if (it.uts > maxUtsSeen) maxUtsSeen = it.uts;
            if (it.uts > 0 && it.uts < minUtsSeen) minUtsSeen = it.uts;
          }

          await upsertPlayBatch(
            sharedDb,
            profileId,
            SOURCE_ID.lastfm,
            items,
            rules,
            params.dupWindowSec,
          );

          await sharedDb.syncStates.put({
            profileId,
            provider: "lastfm",
            username: params.username,
            avatarUrl: params.avatarUrl ?? prevState?.avatarUrl,
            isPro: params.isPro ?? prevState?.isPro,
            registeredUts: params.registeredUts ?? prevState?.registeredUts,
            totalReported: params.totalReported ?? prevState?.totalReported,
            lastSyncedUts: maxUtsSeen,
            oldestSyncedUts: minUtsSeen === Number.MAX_SAFE_INTEGER ? 0 : minUtsSeen,
            lastAnchorToUts: toUts,
            nextPageToFetch: page + 1,
            totalPagesLastRun: totalPagesKnown,
            completedFullSync: false,
            updatedAt: Math.floor(Date.now() / 1000),
          });

          const elapsedSec = Math.max(0.2, (performance.now() - tStart) / 1000);
          const rate = Math.round((pagesDone / elapsedSec) * 10) / 10;
          const remainingPages = Math.max(0, totalPagesKnown - pagesDone);
          const etaSeconds = rate > 0 ? Math.round(remainingPages / rate) : 0;

          onProgress({
            phase: "scrobbles",
            fetchedPages: pagesDone,
            totalPages: totalPagesKnown,
            fetchedPlays,
            totalReported: params.totalReported ?? prevState?.totalReported ?? 0,
            reqPerSec: rate,
            etaSeconds,
          });
        },
      });

      await sharedDb.syncStates.put({
        profileId,
        provider: "lastfm",
        username: params.username,
        avatarUrl: params.avatarUrl ?? prevState?.avatarUrl,
        isPro: params.isPro ?? prevState?.isPro,
        registeredUts: params.registeredUts ?? prevState?.registeredUts,
        totalReported: params.totalReported ?? prevState?.totalReported,
        lastSyncedUts: maxUtsSeen,
        oldestSyncedUts: minUtsSeen === Number.MAX_SAFE_INTEGER ? 0 : minUtsSeen,
        lastAnchorToUts: toUts,
        nextPageToFetch: 1,
        totalPagesLastRun: syncResult.totalPages,
        completedFullSync: true,
        updatedAt: Math.floor(Date.now() / 1000),
      });

      onProgress({
        phase: "indexing",
        fetchedPages: totalPagesKnown,
        totalPages: totalPagesKnown,
        fetchedPlays,
        totalReported: params.totalReported ?? 0,
        reqPerSec: 0,
        etaSeconds: 0,
      });

      const rebuilt = await rebuildIndex(profileId);
      onProgress({
        phase: "done",
        fetchedPages: totalPagesKnown,
        totalPages: totalPagesKnown,
        fetchedPlays,
        totalReported: params.totalReported ?? 0,
        reqPerSec: 0,
        etaSeconds: 0,
      });

      return { ...rebuilt, nowPlaying: syncResult.nowPlaying };
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        await rebuildIndex(profileId);
        onProgress({
          phase: "paused",
          fetchedPages: 0,
          totalPages: totalPagesKnown,
          fetchedPlays,
          totalReported: params.totalReported ?? 0,
          reqPerSec: 0,
          etaSeconds: 0,
        });
        throw err;
      }
      const code = err instanceof LastFmApiError ? err.code : undefined;
      onProgress({
        phase: "error",
        fetchedPages: 0,
        totalPages: totalPagesKnown,
        fetchedPlays,
        totalReported: params.totalReported ?? 0,
        reqPerSec: 0,
        etaSeconds: 0,
        errorCode: code,
        message: err instanceof Error ? err.message : "Sync failed",
      });
      throw err;
    }
  },

  async startListenBrainzSync(
    params: { username: string; mode: "full" | "delta"; dupWindowSec: number },
    onProgress: (ev: SyncProgressEvent) => void,
  ) {
    syncAbort?.abort();
    syncAbort = new AbortController();
    const signal = syncAbort.signal;
    const profileId = `listenbrainz:${params.username.toLowerCase()}`;
    const rules = await sharedDb.userRules.toArray();
    const prevState = await sharedDb.syncStates.get(profileId);
    const minTs = params.mode === "delta" && prevState?.lastSyncedUts ? prevState.lastSyncedUts + 1 : undefined;

    let maxSeen = prevState?.lastSyncedUts ?? 0;
    let minSeen = prevState?.oldestSyncedUts ?? Number.MAX_SAFE_INTEGER;
    const tStart = performance.now();

    try {
      await syncListenBrainzListens({
        username: params.username,
        minTs,
        signal,
        onBatch: async (fetched, estTotal, items) => {
          for (const it of items) {
            if (it.uts > maxSeen) maxSeen = it.uts;
            if (it.uts > 0 && it.uts < minSeen) minSeen = it.uts;
          }
          await upsertPlayBatch(
            sharedDb,
            profileId,
            SOURCE_ID.listenbrainz,
            items,
            rules,
            params.dupWindowSec,
          );
          const elapsed = Math.max(0.2, (performance.now() - tStart) / 1000);
          onProgress({
            phase: "scrobbles",
            fetchedPages: Math.ceil(fetched / 100),
            totalPages: Math.max(1, Math.ceil(estTotal / 100)),
            fetchedPlays: fetched,
            totalReported: estTotal,
            reqPerSec: Math.round((fetched / 100 / elapsed) * 10) / 10,
            etaSeconds: 0,
          });
        },
      });

      await sharedDb.syncStates.put({
        profileId,
        provider: "listenbrainz",
        username: params.username,
        lastSyncedUts: maxSeen,
        oldestSyncedUts: minSeen === Number.MAX_SAFE_INTEGER ? 0 : minSeen,
        completedFullSync: true,
        updatedAt: Math.floor(Date.now() / 1000),
      });

      const rebuilt = await rebuildIndex(profileId);
      onProgress({
        phase: "done",
        fetchedPages: 1,
        totalPages: 1,
        fetchedPlays: 0,
        totalReported: 0,
        reqPerSec: 0,
        etaSeconds: 0,
      });
      return rebuilt;
    } catch (err) {
      onProgress({
        phase: "error",
        fetchedPages: 0,
        totalPages: 1,
        fetchedPlays: 0,
        totalReported: 0,
        reqPerSec: 0,
        etaSeconds: 0,
        message: err instanceof Error ? err.message : "ListenBrainz sync failed",
      });
      throw err;
    }
  },

  async importFile(params: {
    fileName: string;
    bytes: Uint8Array;
    dupWindowSec: number;
  }): Promise<{
    profileId: string;
    username: string;
    importedCount: number;
    hasData: boolean;
    years: number[];
    syncState?: SyncStateRow;
  }> {
    const lower = params.fileName.toLowerCase();
    if (lower.endsWith(".gz") || lower.includes("scrobble-backup")) {
      const jsonText = await gunzipToString(params.bytes);
      const profileId = await restoreBackupJson(sharedDb, jsonText);
      const rebuilt = await rebuildIndex(profileId);
      return {
        profileId,
        username: rebuilt.syncState?.username ?? profileId.split(":")[1] ?? "imported",
        importedCount: activeIndex?.length ?? 0,
        ...rebuilt,
      };
    }

    const text = new TextDecoder().decode(params.bytes);
    const items = await parseImportedTextFile(params.fileName, text);
    const baseName = params.fileName.replace(/\.[^.]+$/, "").slice(0, 32) || "imported";
    const profileId = `file:${baseName.toLowerCase()}`;
    const rules = await sharedDb.userRules.toArray();

    await upsertPlayBatch(
      sharedDb,
      profileId,
      SOURCE_ID.csv_import,
      items,
      rules,
      params.dupWindowSec,
    );

    let minU = Number.MAX_SAFE_INTEGER;
    let maxU = 0;
    for (const it of items) {
      if (it.uts > 0 && it.uts < minU) minU = it.uts;
      if (it.uts > maxU) maxU = it.uts;
    }

    await sharedDb.syncStates.put({
      profileId,
      provider: "file",
      username: baseName,
      lastSyncedUts: maxU,
      oldestSyncedUts: minU === Number.MAX_SAFE_INTEGER ? 0 : minU,
      totalReported: items.length,
      completedFullSync: true,
      updatedAt: Math.floor(Date.now() / 1000),
    });

    const rebuilt = await rebuildIndex(profileId);
    return {
      profileId,
      username: baseName,
      importedCount: items.length,
      ...rebuilt,
    };
  },

  async getOverviewStats(profileId: string, filter: OlapFilter): Promise<OverviewStats> {
    return requireIndex(profileId).getOverviewStats(filter);
  },

  async getBentoPeriodReport(
    profileId: string,
    preset: PeriodPreset,
    filter: OlapFilter,
    yearValue?: number,
  ): Promise<BentoPeriodReport> {
    return requireIndex(profileId).getBentoPeriodReport(preset, filter, yearValue);
  },

  async getRankedEntities(
    profileId: string,
    entityType: EntityType,
    sortBy: SortBasis,
    filter: OlapFilter,
    limit: number,
    offset: number,
  ): Promise<{ total: number; items: RankedEntity[] }> {
    return requireIndex(profileId).getRankedEntities(entityType, sortBy, filter, limit, offset);
  },

  async getTimelineSeries(
    profileId: string,
    granularity: "year" | "month",
    filter: OlapFilter,
  ): Promise<TimelineBucket[]> {
    return requireIndex(profileId).getTimelineSeries(granularity, filter);
  },

  async getListeningClock(profileId: string, filter: OlapFilter): Promise<number[][]> {
    return requireIndex(profileId).getListeningClock(filter);
  },

  async getMergedRemasterSamples(
    profileId: string,
    filter: OlapFilter,
    limit = 8,
  ): Promise<MergedGroupSample[]> {
    return requireIndex(profileId).getMergedRemasterSamples(filter, limit);
  },

  async queryRawPlays(
    profileId: string,
    filter: OlapFilter,
    page: number,
    pageSize: number,
  ): Promise<ExplorerPageResult> {
    return requireIndex(profileId).queryRawPlays(filter, page, pageSize);
  },

  async getUserRules(): Promise<UserNormalizationRule[]> {
    return sharedDb.userRules.toArray();
  },

  async saveUserRules(
    profileId: string | null,
    rules: UserNormalizationRule[],
  ): Promise<{ remapped: number }> {
    await sharedDb.transaction("rw", sharedDb.userRules, async () => {
      await sharedDb.userRules.clear();
      if (rules.length > 0) await sharedDb.userRules.bulkPut(rules);
    });
    const remapped = await recomputeCanonicalKeys(sharedDb, rules);
    if (profileId) {
      await rebuildIndex(profileId);
    }
    return { remapped };
  },

  async clearProfile(profileId: string): Promise<void> {
    await clearProfileData(sharedDb, profileId);
    if (activeProfileId === profileId) {
      activeProfileId = null;
      activeIndex = null;
    }
  },

  async generateExport(
    profileId: string,
    username: string,
    options: ExportOptions,
  ): Promise<{ filename: string; mimeType: string; bytes: Uint8Array }> {
    const stamp = Math.floor(Date.now() / 1000);
    const safeUser = username.replace(/[^a-zA-Z0-9_-]/g, "_");

    if (options.format === "backup_gz") {
      const json = await buildBackupJson(sharedDb, profileId);
      const gz = await gzipString(json);
      return Comlink.transfer(
        {
          filename: `${safeUser}-${stamp}.scrobble-backup.json.gz`,
          mimeType: "application/gzip",
          bytes: gz,
        },
        [gz.buffer],
      );
    }

    const index = requireIndex(profileId);
    const enc = new TextEncoder();

    let filename = `${safeUser}-scrobbles-${stamp}.${options.format}`;
    let mimeType = "text/plain;charset=utf-8";
    let bytes: Uint8Array;

    switch (options.format) {
      case "csv":
        mimeType = "text/csv;charset=utf-8";
        bytes = enc.encode(buildCsvTsv(index, options));
        break;
      case "tsv":
        mimeType = "text/tab-separated-values;charset=utf-8";
        bytes = enc.encode(buildCsvTsv(index, options));
        break;
      case "json":
        mimeType = "application/json;charset=utf-8";
        bytes = enc.encode(buildJsonExport(index, options));
        break;
      case "ndjson":
        mimeType = "application/x-ndjson;charset=utf-8";
        bytes = enc.encode(buildNdjson(index, options));
        break;
      case "listenbrainz":
        filename = `${safeUser}-listenbrainz-${stamp}.jsonl`;
        mimeType = "application/x-ndjson;charset=utf-8";
        bytes = enc.encode(buildListenBrainzJsonl(index, options));
        break;
      case "parquet": {
        filename = `${safeUser}-scrobbles-${stamp}.parquet`;
        mimeType = "application/vnd.apache.parquet";
        const buf = await buildParquetBytes(index, options);
        bytes = new Uint8Array(buf);
        break;
      }
      case "xlsx":
        filename = `${safeUser}-scrobbles-${stamp}.xlsx`;
        mimeType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        bytes = await buildXlsxBytes(index, options);
        break;
      case "sqlite":
        filename = `${safeUser}-scrobbles-${stamp}.db`;
        mimeType = "application/vnd.sqlite3";
        bytes = await buildSqliteBytes(index, options);
        break;
      case "markdown":
        filename = `${safeUser}-report-${stamp}.md`;
        mimeType = "text/markdown;charset=utf-8";
        bytes = enc.encode(buildMarkdownReport(index, username, options));
        break;
      case "m3u8":
        filename = `${safeUser}-playlist-${stamp}.m3u8`;
        mimeType = "audio/x-mpegurl;charset=utf-8";
        bytes = enc.encode(buildM3u8Playlist(index, options));
        break;
      case "xspf":
        filename = `${safeUser}-playlist-${stamp}.xspf`;
        mimeType = "application/xspf+xml;charset=utf-8";
        bytes = enc.encode(buildXspfPlaylist(index, `${username} Scrobbles`, options));
        break;
      default:
        throw new Error(`Unsupported export format: ${options.format}`);
    }

    return Comlink.transfer({ filename, mimeType, bytes }, [bytes.buffer]);
  },
};

export type AnalyticsWorkerApi = typeof workerApi;

Comlink.expose(workerApi);
