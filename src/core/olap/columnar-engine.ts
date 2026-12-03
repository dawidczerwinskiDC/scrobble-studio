import {
  PLAY_FLAGS,
  type BentoCategorySummary,
  type BentoPeriodReport,
  type EntityType,
  type ExplorerPageResult,
  type ExplorerPlayItem,
  type LovedTrackRow,
  type MergedGroupSample,
  type OlapFilter,
  type OverviewStats,
  type PeriodPreset,
  type PlayRow,
  type RankedEntity,
  type SortBasis,
  type SourceId,
  type TimelineBucket,
  type TrackDictRow,
} from "@/core/domain/ledger";
import { getLocalDateParts, getLocalEpochDays } from "@/core/i18n/format";

export class ColumnarIndex {
  public readonly length: number;
  public readonly uts: Uint32Array;
  public readonly trackId: Uint32Array;
  public readonly flags: Uint8Array;
  public readonly msPlayed: Uint32Array;
  public readonly sourceId: Uint8Array;
  public readonly trackMap: Map<number, TrackDictRow>;
  public readonly lovedSet: Set<string>;
  private readonly playIds: Uint32Array;

  private constructor(
    plays: PlayRow[],
    tracks: TrackDictRow[],
    loved: LovedTrackRow[],
  ) {
    // Keep internal index sorted descending by timestamp for fast explorer paging
    const sorted = [...plays].sort((a, b) => b.uts - a.uts);
    const n = sorted.length;
    this.length = n;
    this.playIds = new Uint32Array(n);
    this.uts = new Uint32Array(n);
    this.trackId = new Uint32Array(n);
    this.flags = new Uint8Array(n);
    this.msPlayed = new Uint32Array(n);
    this.sourceId = new Uint8Array(n);
    this.trackMap = new Map();
    this.lovedSet = new Set();

    for (const t of tracks) {
      if (t.id !== undefined) this.trackMap.set(t.id, t);
    }
    for (const l of loved) {
      this.lovedSet.add(`${l.canonArtistKey}\0${l.canonTrackKey}`);
    }

    for (let i = 0; i < n; i++) {
      const p = sorted[i]!;
      this.playIds[i] = p.id ?? i + 1;
      this.uts[i] = p.uts;
      this.trackId[i] = p.trackId;
      this.sourceId[i] = p.sourceId;
      this.msPlayed[i] = p.msPlayed ?? 0;

      let f = p.flags;
      const tr = this.trackMap.get(p.trackId);
      if (tr && this.lovedSet.has(`${tr.canonArtistKey}\0${tr.canonTrackKey}`)) {
        f |= PLAY_FLAGS.LOVED;
      }
      this.flags[i] = f;
    }
  }

  public static fromRows(
    plays: PlayRow[],
    tracks: TrackDictRow[],
    loved: LovedTrackRow[],
  ): ColumnarIndex {
    return new ColumnarIndex(plays, tracks, loved);
  }

  public getFilteredIndices(filter: OlapFilter): number[] {
    const indices: number[] = [];
    const q = filter.search?.trim().toLowerCase() ?? "";

    for (let i = 0; i < this.length; i++) {
      const f = this.flags[i]!;
      const u = this.uts[i]!;

      if (filter.excludeDuplicates && (f & PLAY_FLAGS.PROBABLE_DUP) !== 0) continue;
      if (!filter.includeUntimestamped && ((f & PLAY_FLAGS.UNTIMESTAMPED) !== 0 || u === 0)) continue;
      if (filter.lovedOnly && (f & PLAY_FLAGS.LOVED) === 0) continue;
      if (filter.fromUts !== undefined && u > 0 && u < filter.fromUts) continue;
      if (filter.toUts !== undefined && u > 0 && u > filter.toUts) continue;

      if (q) {
        const tr = this.trackMap.get(this.trackId[i]!);
        if (!tr) continue;
        const match =
          tr.artist.toLowerCase().includes(q) ||
          tr.album.toLowerCase().includes(q) ||
          tr.track.toLowerCase().includes(q);
        if (!match) continue;
      }

      indices.push(i);
    }
    return indices;
  }

  private resolveKeyAndDisplay(
    tr: TrackDictRow,
    entityType: EntityType,
    viewMode: OlapFilter["viewMode"],
  ): { key: string; name: string; subtitle?: string } {
    if (viewMode === "canonical") {
      if (entityType === "artist") {
        return { key: tr.canonArtistKey, name: tr.artist };
      }
      if (entityType === "album") {
        const alb = tr.canonAlbumKey || "__unknown__";
        return {
          key: `${tr.canonArtistKey}\0${alb}`,
          name: tr.album || "(No Album)",
          subtitle: tr.artist,
        };
      }
      return {
        key: `${tr.canonArtistKey}\0${tr.canonTrackKey}`,
        name: tr.track,
        subtitle: tr.artist,
      };
    }

    if (entityType === "artist") {
      return { key: tr.artist, name: tr.artist };
    }
    if (entityType === "album") {
      return {
        key: `${tr.artist}\0${tr.album}`,
        name: tr.album || "(No Album)",
        subtitle: tr.artist,
      };
    }
    return {
      key: `${tr.artist}\0${tr.track}`,
      name: tr.track,
      subtitle: tr.artist,
    };
  }

  public getOverviewStats(filter: OlapFilter): OverviewStats {
    const indices = this.getFilteredIndices(filter);
    const artists = new Set<string>();
    const albums = new Set<string>();
    const tracks = new Set<string>();
    const daySet = new Set<number>();
    const canonicalVariantTracker = new Map<string, Set<string>>();

    let untimestampedCount = 0;
    let probableDupCount = 0;
    let rawPlays = 0;
    let firstUts = Number.MAX_SAFE_INTEGER;
    let lastUts = 0;

    for (let i = 0; i < this.length; i++) {
      rawPlays++;
      const f = this.flags[i]!;
      if ((f & PLAY_FLAGS.UNTIMESTAMPED) !== 0 || this.uts[i]! === 0) untimestampedCount++;
      if ((f & PLAY_FLAGS.PROBABLE_DUP) !== 0) probableDupCount++;
    }

    for (const idx of indices) {
      const tr = this.trackMap.get(this.trackId[idx]!);
      if (!tr) continue;
      const u = this.uts[idx]!;
      const a = this.resolveKeyAndDisplay(tr, "artist", filter.viewMode);
      const al = this.resolveKeyAndDisplay(tr, "album", filter.viewMode);
      const t = this.resolveKeyAndDisplay(tr, "track", filter.viewMode);
      artists.add(a.key);
      if (tr.album) albums.add(al.key);
      tracks.add(t.key);

      const cTrackKey = `${tr.canonArtistKey}\0${tr.canonTrackKey}`;
      let variants = canonicalVariantTracker.get(cTrackKey);
      if (!variants) {
        variants = new Set();
        canonicalVariantTracker.set(cTrackKey, variants);
      }
      variants.add(tr.track);

      if (u > 0) {
        if (u < firstUts) firstUts = u;
        if (u > lastUts) lastUts = u;
        daySet.add(getLocalEpochDays(u, filter.timezone));
      }
    }

    const sortedDays = Array.from(daySet).sort((a, b) => a - b);
    let longestDayStreak = 0;
    let currentRun = 0;
    for (let i = 0; i < sortedDays.length; i++) {
      if (i === 0 || sortedDays[i]! === sortedDays[i - 1]! + 1) {
        currentRun++;
      } else {
        currentRun = 1;
      }
      if (currentRun > longestDayStreak) longestDayStreak = currentRun;
    }

    const todayEpochDay = getLocalEpochDays(Math.floor(Date.now() / 1000), filter.timezone);
    let currentDayStreak = 0;
    if (sortedDays.length > 0) {
      const lastDay = sortedDays[sortedDays.length - 1]!;
      if (todayEpochDay - lastDay <= 1) {
        currentDayStreak = 1;
        for (let i = sortedDays.length - 2; i >= 0; i--) {
          if (sortedDays[i + 1]! - sortedDays[i]! === 1) currentDayStreak++;
          else break;
        }
      }
    }

    let mergedRemasterCount = 0;
    for (const v of canonicalVariantTracker.values()) {
      if (v.size > 1) mergedRemasterCount += v.size - 1;
    }

    const activeDays = sortedDays.length;
    return {
      totalPlays: indices.length,
      rawPlays,
      uniqueArtists: artists.size,
      uniqueAlbums: albums.size,
      uniqueTracks: tracks.size,
      lovedCount: this.lovedSet.size,
      untimestampedCount,
      probableDupCount,
      activeDays,
      avgPerActiveDay: activeDays > 0 ? Math.round((indices.length / activeDays) * 10) / 10 : 0,
      longestDayStreak,
      currentDayStreak,
      firstUts: firstUts === Number.MAX_SAFE_INTEGER ? 0 : firstUts,
      lastUts,
      mergedRemasterCount,
    };
  }

  public getRankedEntities(
    entityType: EntityType,
    sortBy: SortBasis,
    filter: OlapFilter,
    limit = 50,
    offset = 0,
    lite = false,
  ): { total: number; items: RankedEntity[] } {
    const indices = this.getFilteredIndices(filter);
    const trackDays = !lite || sortBy === "separate-days" || sortBy === "consecutive-days" || sortBy === "max-single-day";

    interface Acc {
      key: string;
      name: string;
      subtitle?: string;
      count: number;
      artUrl?: string;
      firstUts: number;
      lastUts: number;
      days: Set<number>;
      dayCounts: Map<number, number>;
      variants: Set<string>;
      bestNameCount: number;
      nameCounts: Map<string, number>;
    }

    const map = new Map<string, Acc>();

    for (const idx of indices) {
      const tr = this.trackMap.get(this.trackId[idx]!);
      if (!tr) continue;
      if (entityType === "album" && !tr.album) continue;

      const { key, name, subtitle } = this.resolveKeyAndDisplay(tr, entityType, filter.viewMode);
      const u = this.uts[idx]!;
      let acc = map.get(key);
      if (!acc) {
        acc = {
          key,
          name,
          subtitle,
          count: 0,
          artUrl: tr.albumArtUrl,
          firstUts: u || Number.MAX_SAFE_INTEGER,
          lastUts: u,
          days: new Set(),
          dayCounts: new Map(),
          variants: new Set(),
          bestNameCount: 0,
          nameCounts: new Map(),
        };
        map.set(key, acc);
      }

      acc.count++;
      if (!acc.artUrl && tr.albumArtUrl) acc.artUrl = tr.albumArtUrl;

      if (!lite) {
        const nc = (acc.nameCounts.get(name) ?? 0) + 1;
        acc.nameCounts.set(name, nc);
        if (nc > acc.bestNameCount) {
          acc.bestNameCount = nc;
          acc.name = name;
          acc.subtitle = subtitle;
        }
        acc.variants.add(entityType === "album" ? tr.album : entityType === "track" ? tr.track : tr.artist);
      }

      if (u > 0) {
        if (u < acc.firstUts) acc.firstUts = u;
        if (u > acc.lastUts) acc.lastUts = u;
        if (trackDays) {
          const epDay = getLocalEpochDays(u, filter.timezone);
          acc.days.add(epDay);
          acc.dayCounts.set(epDay, (acc.dayCounts.get(epDay) ?? 0) + 1);
        }
      }
    }

    const list: RankedEntity[] = [];
    for (const acc of map.values()) {
      let maxSingleDay = 0;
      for (const c of acc.dayCounts.values()) {
        if (c > maxSingleDay) maxSingleDay = c;
      }
      let maxConsecutiveDays = 0;
      if (sortBy === "consecutive-days" || list.length < 100) {
        const sortedDays = Array.from(acc.days).sort((a, b) => a - b);
        let run = 0;
        for (let i = 0; i < sortedDays.length; i++) {
          run = i === 0 || sortedDays[i]! === sortedDays[i - 1]! + 1 ? run + 1 : 1;
          if (run > maxConsecutiveDays) maxConsecutiveDays = run;
        }
      }

      list.push({
        key: acc.key,
        name: acc.name,
        subtitle: acc.subtitle,
        count: acc.count,
        rawCount: acc.count,
        separateDays: acc.days.size,
        maxConsecutiveDays,
        maxSingleDay,
        firstUts: acc.firstUts === Number.MAX_SAFE_INTEGER ? 0 : acc.firstUts,
        lastUts: acc.lastUts,
        artUrl: acc.artUrl,
        mergedVariants: acc.variants.size,
      });
    }

    list.sort((a, b) => {
      switch (sortBy) {
        case "separate-days":
          return b.separateDays - a.separateDays || b.count - a.count;
        case "consecutive-days":
          return b.maxConsecutiveDays - a.maxConsecutiveDays || b.count - a.count;
        case "max-single-day":
          return b.maxSingleDay - a.maxSingleDay || b.count - a.count;
        case "earliest":
          return (a.firstUts || Number.MAX_SAFE_INTEGER) - (b.firstUts || Number.MAX_SAFE_INTEGER);
        case "latest":
          return b.lastUts - a.lastUts;
        case "scrobbles":
        default:
          return b.count - a.count;
      }
    });

    return {
      total: list.length,
      items: list.slice(offset, offset + limit),
    };
  }

  public getBentoPeriodReport(
    preset: PeriodPreset,
    filter: OlapFilter,
    yearValue?: number,
  ): BentoPeriodReport {
    const nowSec = Math.floor(Date.now() / 1000);
    let fromUts = filter.fromUts ?? 0;
    let toUts = filter.toUts ?? nowSec;
    let label = "All Time";

    if (preset === "7d") {
      fromUts = nowSec - 7 * 86400;
      toUts = nowSec;
      label = "7D";
    } else if (preset === "30d") {
      fromUts = nowSec - 30 * 86400;
      toUts = nowSec;
      label = "30D";
    } else if (preset === "90d") {
      fromUts = nowSec - 90 * 86400;
      toUts = nowSec;
      label = "90D";
    } else if (preset === "365d") {
      fromUts = nowSec - 365 * 86400;
      toUts = nowSec;
      label = "12M";
    } else if (preset === "year" && yearValue) {
      fromUts = Math.floor(Date.UTC(yearValue, 0, 1) / 1000);
      toUts = Math.floor(Date.UTC(yearValue, 11, 31, 23, 59, 59) / 1000);
      label = String(yearValue);
    } else if (preset === "all") {
      let minU = Number.MAX_SAFE_INTEGER;
      let maxU = 0;
      for (let i = 0; i < this.length; i++) {
        const u = this.uts[i]!;
        if (u > 0) {
          if (u < minU) minU = u;
          if (u > maxU) maxU = u;
        }
      }
      fromUts = minU === Number.MAX_SAFE_INTEGER ? 0 : minU;
      toUts = maxU || nowSec;
    }

    const periodFilter: OlapFilter = {
      ...filter,
      fromUts: preset === "all" ? undefined : fromUts,
      toUts: preset === "all" ? undefined : toUts,
    };

    const currentIndices = this.getFilteredIndices(periodFilter);
    const artistsRanked = this.getRankedEntities("artist", "scrobbles", periodFilter, 5, 0, true);
    const albumsRanked = this.getRankedEntities("album", "scrobbles", periodFilter, 5, 0, true);
    const tracksRanked = this.getRankedEntities("track", "scrobbles", periodFilter, 5, 0, true);

    // Compute previous window for period-over-period delta %
    let prevPlays: number | null = null;
    let prevArtists: number | null = null;
    let prevAlbums: number | null = null;
    let prevTracks: number | null = null;

    if (preset !== "all" && toUts > fromUts) {
      const span = toUts - fromUts;
      const prevFilter: OlapFilter = {
        ...filter,
        fromUts: fromUts - span - 1,
        toUts: fromUts - 1,
      };
      const prevIndices = this.getFilteredIndices(prevFilter);
      if (prevIndices.length > 0) {
        prevPlays = prevIndices.length;
        prevArtists = this.getRankedEntities("artist", "scrobbles", prevFilter, 1, 0, true).total;
        prevAlbums = this.getRankedEntities("album", "scrobbles", prevFilter, 1, 0, true).total;
        prevTracks = this.getRankedEntities("track", "scrobbles", prevFilter, 1, 0, true).total;
      }
    }

    // Build 12-bucket sparklines of unique entities per bucket
    const BUCKETS = 12;
    const span = Math.max(1, toUts - fromUts);
    const artistBuckets = Array.from({ length: BUCKETS }, () => new Set<string>());
    const albumBuckets = Array.from({ length: BUCKETS }, () => new Set<string>());
    const trackBuckets = Array.from({ length: BUCKETS }, () => new Set<string>());

    for (const idx of currentIndices) {
      const u = this.uts[idx]!;
      const tr = this.trackMap.get(this.trackId[idx]!);
      if (!tr || u <= 0) continue;
      const b = Math.min(BUCKETS - 1, Math.max(0, Math.floor(((u - fromUts) / span) * BUCKETS)));
      artistBuckets[b]!.add(this.resolveKeyAndDisplay(tr, "artist", filter.viewMode).key);
      if (tr.album) albumBuckets[b]!.add(this.resolveKeyAndDisplay(tr, "album", filter.viewMode).key);
      trackBuckets[b]!.add(this.resolveKeyAndDisplay(tr, "track", filter.viewMode).key);
    }

    const pctDelta = (cur: number, prev: number | null) =>
      prev && prev > 0 ? Math.round(((cur - prev) / prev) * 100) : null;

    const buildCat = (
      ranked: { total: number; items: RankedEntity[] },
      prev: number | null,
      buckets: Set<string>[],
    ): BentoCategorySummary => ({
      totalUnique: ranked.total,
      prevUnique: prev,
      deltaPct: pctDelta(ranked.total, prev),
      sparkline: buckets.map((s) => s.size),
      top: ranked.items,
    });

    return {
      label,
      fromUts,
      toUts,
      totalPlays: currentIndices.length,
      prevPlays,
      playsDeltaPct: pctDelta(currentIndices.length, prevPlays),
      artists: buildCat(artistsRanked, prevArtists, artistBuckets),
      albums: buildCat(albumsRanked, prevAlbums, albumBuckets),
      tracks: buildCat(tracksRanked, prevTracks, trackBuckets),
    };
  }

  public getTimelineSeries(granularity: "year" | "month", filter: OlapFilter): TimelineBucket[] {
    const indices = this.getFilteredIndices({ ...filter, includeUntimestamped: false });
    const buckets = new Map<string, { uts: number; count: number }>();

    for (const idx of indices) {
      const u = this.uts[idx]!;
      if (u <= 0) continue;
      const parts = getLocalDateParts(u, filter.timezone);
      const label =
        granularity === "year"
          ? String(parts.year)
          : `${parts.year}-${parts.month < 10 ? `0${parts.month}` : parts.month}`;
      const existing = buckets.get(label);
      if (existing) existing.count++;
      else buckets.set(label, { uts: u, count: 1 });
    }

    return Array.from(buckets.entries())
      .map(([label, v]) => ({ label, uts: v.uts, count: v.count }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }

  /** Returns 7x24 matrix [weekday 0=Mon..6=Sun][hour 0..23] in user's IANA timezone */
  public getListeningClock(filter: OlapFilter): number[][] {
    const matrix = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
    const indices = this.getFilteredIndices({ ...filter, includeUntimestamped: false });

    for (const idx of indices) {
      const u = this.uts[idx]!;
      if (u <= 0) continue;
      const parts = getLocalDateParts(u, filter.timezone);
      matrix[parts.weekday]![parts.hour]!++;
    }
    return matrix;
  }

  public getMergedRemasterSamples(filter: OlapFilter, limit = 8): MergedGroupSample[] {
    if (filter.viewMode !== "canonical") return [];
    const indices = this.getFilteredIndices(filter);
    const groups = new Map<
      string,
      {
        artist: string;
        totalPlays: number;
        variants: Map<string, { rawTrack: string; rawAlbum: string; count: number }>;
      }
    >();

    for (const idx of indices) {
      const tr = this.trackMap.get(this.trackId[idx]!);
      if (!tr) continue;
      const ck = `${tr.canonArtistKey}\0${tr.canonTrackKey}`;
      let g = groups.get(ck);
      if (!g) {
        g = { artist: tr.artist, totalPlays: 0, variants: new Map() };
        groups.set(ck, g);
      }
      g.totalPlays++;
      const vKey = `${tr.track}\0${tr.album}`;
      const existing = g.variants.get(vKey);
      if (existing) existing.count++;
      else g.variants.set(vKey, { rawTrack: tr.track, rawAlbum: tr.album, count: 1 });
    }

    const merged: MergedGroupSample[] = [];
    for (const [canonKey, g] of groups) {
      if (g.variants.size <= 1) continue;
      const variants = Array.from(g.variants.values()).sort((a, b) => b.count - a.count);
      merged.push({
        canonKey,
        displayName: variants[0]!.rawTrack,
        artist: g.artist,
        totalPlays: g.totalPlays,
        variants,
      });
    }

    return merged.sort((a, b) => b.totalPlays - a.totalPlays).slice(0, limit);
  }

  public queryRawPlays(filter: OlapFilter, page: number, pageSize: number): ExplorerPageResult {
    const indices = this.getFilteredIndices(filter);
    const start = page * pageSize;
    const slice = indices.slice(start, start + pageSize);
    const items: ExplorerPlayItem[] = [];

    for (const idx of slice) {
      const tr = this.trackMap.get(this.trackId[idx]!);
      if (!tr) continue;
      items.push({
        id: this.playIds[idx]!,
        uts: this.uts[idx]!,
        artist: tr.artist,
        album: tr.album,
        track: tr.track,
        canonArtistKey: tr.canonArtistKey,
        canonAlbumKey: tr.canonAlbumKey,
        canonTrackKey: tr.canonTrackKey,
        extractedEdition: tr.extractedEdition,
        sourceId: this.sourceId[idx]! as SourceId,
        flags: this.flags[idx]!,
        msPlayed: this.msPlayed[idx] || undefined,
        artUrl: tr.albumArtUrl,
      });
    }

    return { total: indices.length, items };
  }
}
