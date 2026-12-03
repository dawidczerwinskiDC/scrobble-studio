import Dexie, { type Table } from "dexie";
import { canonicalizeTrack } from "@/core/canonical/normalize";
import {
  PLAY_FLAGS,
  type LovedTrackRow,
  type PlayRow,
  type SourceId,
  type SyncStateRow,
  type TrackDictRow,
  type UserNormalizationRule,
} from "@/core/domain/ledger";
import type { IngestedLovedItem, IngestedScrobbleItem } from "@/core/ingestion/lastfm-client";

export class ScrobbleStudioDB extends Dexie {
  tracks!: Table<TrackDictRow, number>;
  plays!: Table<PlayRow, number>;
  lovedTracks!: Table<LovedTrackRow, string>;
  syncStates!: Table<SyncStateRow, string>;
  userRules!: Table<UserNormalizationRule, string>;

  constructor(name = "scrobble_studio_v1") {
    super(name);
    this.version(1).stores({
      tracks: "++id, &rawKey, canonArtistKey, canonAlbumKey, canonTrackKey",
      plays: "++id, [profileId+uts], profileId, trackId, sourceId",
      lovedTracks: "&key, profileId",
      syncStates: "&profileId",
      userRules: "&id, scope",
    });
  }
}

export const sharedDb = new ScrobbleStudioDB();

export function makeRawTrackKey(artist: string, album: string, track: string): string {
  return `${artist}\0${album}\0${track}`;
}

export async function clearProfileData(db: ScrobbleStudioDB, profileId: string): Promise<void> {
  await db.transaction("rw", db.plays, db.lovedTracks, db.syncStates, async () => {
    await db.plays.where("profileId").equals(profileId).delete();
    await db.lovedTracks.where("profileId").equals(profileId).delete();
    await db.syncStates.where("profileId").equals(profileId).delete();
  });
}

/**
 * Interns unique tracks into `tracks` dictionary and inserts deduplicated `PlayRow`s
 * in <=5,000 row chunks (safe for iOS Safari IndexedDB transactions).
 */
export async function upsertPlayBatch(
  db: ScrobbleStudioDB,
  profileId: string,
  sourceId: SourceId,
  items: IngestedScrobbleItem[],
  rules: UserNormalizationRule[] = [],
  dupWindowSec = 45,
): Promise<{ inserted: number }> {
  if (items.length === 0) return { inserted: 0 };

  const CHUNK_SIZE = 5000;
  let totalInserted = 0;

  for (let offset = 0; offset < items.length; offset += CHUNK_SIZE) {
    const chunk = items.slice(offset, offset + CHUNK_SIZE);
    await db.transaction("rw", db.tracks, db.plays, async () => {
      // 1. Intern unique rawKeys in `tracks` dictionary
      const uniqueRawMap = new Map<string, IngestedScrobbleItem>();
      for (const item of chunk) {
        const rk = makeRawTrackKey(item.artist, item.album, item.track);
        if (!uniqueRawMap.has(rk)) uniqueRawMap.set(rk, item);
      }

      const rawKeys = Array.from(uniqueRawMap.keys());
      const existingTracks = await db.tracks.where("rawKey").anyOf(rawKeys).toArray();
      const rawKeyToId = new Map<string, number>();
      const trackCanonById = new Map<number, string>();

      for (const t of existingTracks) {
        if (t.id !== undefined) {
          rawKeyToId.set(t.rawKey, t.id);
          trackCanonById.set(t.id, `${t.canonArtistKey}\0${t.canonTrackKey}`);
        }
      }

      const missingTracks: TrackDictRow[] = [];
      for (const [rk, item] of uniqueRawMap) {
        if (rawKeyToId.has(rk)) continue;
        const canon = canonicalizeTrack(item.artist, item.album, item.track, rules);
        missingTracks.push({
          rawKey: rk,
          artist: item.artist,
          album: item.album,
          track: item.track,
          canonArtistKey: canon.canonArtistKey,
          canonAlbumKey: canon.canonAlbumKey,
          canonTrackKey: canon.canonTrackKey,
          extractedEdition: canon.extractedEdition,
          artistMbid: item.artistMbid,
          albumMbid: item.albumMbid,
          trackMbid: item.trackMbid,
          albumArtUrl: item.albumArtUrl,
        });
      }

      if (missingTracks.length > 0) {
        const ids = (await db.tracks.bulkAdd(missingTracks, { allKeys: true })) as number[];
        for (let i = 0; i < missingTracks.length; i++) {
          const id = ids[i]!;
          const mt = missingTracks[i]!;
          rawKeyToId.set(mt.rawKey, id);
          trackCanonById.set(id, `${mt.canonArtistKey}\0${mt.canonTrackKey}`);
        }
      }

      // 2. Load existing plays within timestamp range for idempotency & duplicate detection
      let minUts = Number.MAX_SAFE_INTEGER;
      let maxUts = 0;
      for (const item of chunk) {
        if (item.uts < minUts) minUts = item.uts;
        if (item.uts > maxUts) maxUts = item.uts;
      }

      const nearbyExisting = await db.plays
        .where("[profileId+uts]")
        .between(
          [profileId, Math.max(0, minUts - dupWindowSec)],
          [profileId, maxUts + dupWindowSec],
          true,
          true,
        )
        .toArray();

      // Exact play signature set guarantees idempotency across re-syncs
      const existingSig = new Set<string>();
      const seenTrackTimes = new Map<string, number[]>();

      for (const ep of nearbyExisting) {
        existingSig.add(`${ep.uts}:${ep.trackId}:${ep.sourceId}`);
        if (ep.uts > 0) {
          let cKey = trackCanonById.get(ep.trackId);
          if (!cKey) {
            const tr = await db.tracks.get(ep.trackId);
            if (tr) {
              cKey = `${tr.canonArtistKey}\0${tr.canonTrackKey}`;
              trackCanonById.set(ep.trackId, cKey);
            }
          }
          if (cKey) {
            const arr = seenTrackTimes.get(cKey) ?? [];
            arr.push(ep.uts);
            seenTrackTimes.set(cKey, arr);
          }
        }
      }

      // Sort chunk chronologically so earliest play wins and subsequent <=45s plays get PROBABLE_DUP
      const sortedChunk = [...chunk].sort((a, b) => a.uts - b.uts);
      const rowsToInsert: PlayRow[] = [];

      for (const item of sortedChunk) {
        const rk = makeRawTrackKey(item.artist, item.album, item.track);
        const trackId = rawKeyToId.get(rk);
        if (trackId === undefined) continue;

        const sig = `${item.uts}:${trackId}:${sourceId}`;
        if (existingSig.has(sig)) continue;
        existingSig.add(sig);

        let flags = 0;
        if (item.isUntimestamped || item.uts <= 0) {
          flags |= PLAY_FLAGS.UNTIMESTAMPED;
        } else if (dupWindowSec > 0) {
          const cKey = trackCanonById.get(trackId);
          if (cKey) {
            const times = seenTrackTimes.get(cKey) ?? [];
            const isDup = times.some((t) => Math.abs(t - item.uts) <= dupWindowSec);
            if (isDup) flags |= PLAY_FLAGS.PROBABLE_DUP;
            times.push(item.uts);
            seenTrackTimes.set(cKey, times);
          }
        }
        if (item.msPlayed !== undefined && item.msPlayed > 0) {
          flags |= PLAY_FLAGS.EXACT_MS;
        }

        rowsToInsert.push({
          profileId,
          uts: item.uts,
          trackId,
          sourceId,
          flags,
          msPlayed: item.msPlayed,
        });
      }

      if (rowsToInsert.length > 0) {
        await db.plays.bulkAdd(rowsToInsert);
        totalInserted += rowsToInsert.length;
      }
    });
  }

  return { inserted: totalInserted };
}

export async function saveLovedTracks(
  db: ScrobbleStudioDB,
  profileId: string,
  items: IngestedLovedItem[],
  rules: UserNormalizationRule[] = [],
): Promise<void> {
  const rows: LovedTrackRow[] = items.map((item) => {
    const canon = canonicalizeTrack(item.artist, "", item.track, rules);
    return {
      key: `${profileId}::${canon.canonArtistKey}\0${canon.canonTrackKey}`,
      profileId,
      artist: item.artist,
      track: item.track,
      canonArtistKey: canon.canonArtistKey,
      canonTrackKey: canon.canonTrackKey,
      lovedUts: item.lovedUts,
    };
  });

  await db.transaction("rw", db.lovedTracks, async () => {
    await db.lovedTracks.where("profileId").equals(profileId).delete();
    if (rows.length > 0) await db.lovedTracks.bulkPut(rows);
  });
}

/**
 * Recomputes canonical keys strictly across the `tracks` dictionary (~25k rows, <15ms in browser)
 * without touching the `plays` table.
 */
export async function recomputeCanonicalKeys(
  db: ScrobbleStudioDB,
  rules: UserNormalizationRule[],
): Promise<number> {
  const allTracks = await db.tracks.toArray();
  const updated: TrackDictRow[] = [];

  for (const t of allTracks) {
    const canon = canonicalizeTrack(t.artist, t.album, t.track, rules);
    if (
      canon.canonArtistKey !== t.canonArtistKey ||
      canon.canonAlbumKey !== t.canonAlbumKey ||
      canon.canonTrackKey !== t.canonTrackKey ||
      canon.extractedEdition !== t.extractedEdition
    ) {
      updated.push({
        ...t,
        canonArtistKey: canon.canonArtistKey,
        canonAlbumKey: canon.canonAlbumKey,
        canonTrackKey: canon.canonTrackKey,
        extractedEdition: canon.extractedEdition,
      });
    }
  }

  if (updated.length > 0) {
    await db.tracks.bulkPut(updated);
  }
  return updated.length;
}
