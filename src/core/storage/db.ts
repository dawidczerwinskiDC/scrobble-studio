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
          displayArtist: canon.displayArtist,
          displayAlbum: canon.displayAlbum,
          displayTrack: canon.displayTrack,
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

      // 2. Partition timestamped vs pre-2005 untimestamped (uts = 0) plays
      const timestampedItems: IngestedScrobbleItem[] = [];
      const untimestampedItems: IngestedScrobbleItem[] = [];
      for (const item of chunk) {
        if (item.isUntimestamped || item.uts <= 0) {
          untimestampedItems.push(item);
        } else {
          timestampedItems.push(item);
        }
      }

      const rowsToInsert: PlayRow[] = [];

      // 3a. Timestamped plays: query ONLY the tight [minUts - window, maxUts + window] range (uts >= 1)
      if (timestampedItems.length > 0) {
        let minUts = Number.MAX_SAFE_INTEGER;
        let maxUts = 0;
        for (const item of timestampedItems) {
          if (item.uts < minUts) minUts = item.uts;
          if (item.uts > maxUts) maxUts = item.uts;
        }

        const nearbyExisting = await db.plays
          .where("[profileId+uts]")
          .between(
            [profileId, Math.max(1, minUts - dupWindowSec)],
            [profileId, maxUts + dupWindowSec],
            true,
            true,
          )
          .toArray();

        // Bulk-load any missing track dictionary entries in ONE query (zero N+1 db.tracks.get)
        const unknownTrackIds = new Set<number>();
        for (const ep of nearbyExisting) {
          if (!trackCanonById.has(ep.trackId)) unknownTrackIds.add(ep.trackId);
        }
        if (unknownTrackIds.size > 0) {
          const fetchedTracks = await db.tracks.bulkGet(Array.from(unknownTrackIds));
          for (const tr of fetchedTracks) {
            if (tr?.id !== undefined) {
              trackCanonById.set(tr.id, `${tr.canonArtistKey}\0${tr.canonTrackKey}`);
            }
          }
        }

        const existingSig = new Set<string>();
        const seenTrackTimes = new Map<string, number[]>();
        for (const ep of nearbyExisting) {
          existingSig.add(`${ep.uts}:${ep.trackId}:${ep.sourceId}`);
          const cKey = trackCanonById.get(ep.trackId);
          if (cKey) {
            const arr = seenTrackTimes.get(cKey) ?? [];
            arr.push(ep.uts);
            seenTrackTimes.set(cKey, arr);
          }
        }

        const sortedTs = [...timestampedItems].sort((a, b) => a.uts - b.uts);
        for (const item of sortedTs) {
          const rk = makeRawTrackKey(item.artist, item.album, item.track);
          const trackId = rawKeyToId.get(rk);
          if (trackId === undefined) continue;

          const sig = `${item.uts}:${trackId}:${sourceId}`;
          if (existingSig.has(sig)) continue;
          existingSig.add(sig);

          let flags = 0;
          if (dupWindowSec > 0) {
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
      }

      // 3b. Untimestamped (pre-2005 uts=0) plays: query ONLY uts=0 index bucket; allow repeated plays across distinct scrobbles
      if (untimestampedItems.length > 0) {
        const existingUntimed = await db.plays
          .where("[profileId+uts]")
          .equals([profileId, 0])
          .toArray();

        const existingCounts = new Map<string, number>();
        for (const ep of existingUntimed) {
          const k = `${ep.trackId}:${ep.sourceId}`;
          existingCounts.set(k, (existingCounts.get(k) ?? 0) + 1);
        }

        const seenInBatch = new Map<string, number>();
        for (const item of untimestampedItems) {
          const rk = makeRawTrackKey(item.artist, item.album, item.track);
          const trackId = rawKeyToId.get(rk);
          if (trackId === undefined) continue;

          const k = `${trackId}:${sourceId}`;
          const nextIdx = (seenInBatch.get(k) ?? 0) + 1;
          seenInBatch.set(k, nextIdx);

          if (nextIdx <= (existingCounts.get(k) ?? 0)) {
            continue;
          }

          let flags: number = PLAY_FLAGS.UNTIMESTAMPED;
          if (item.msPlayed !== undefined && item.msPlayed > 0) {
            flags |= PLAY_FLAGS.EXACT_MS;
          }
          rowsToInsert.push({
            profileId,
            uts: 0,
            trackId,
            sourceId,
            flags,
            msPlayed: item.msPlayed,
          });
        }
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
 * Recomputes canonical keys across `tracks` AND `lovedTracks` inside a single transaction
 * when user normalization rules change, keeping loved status aligned with canonical entities.
 */
export async function recomputeCanonicalKeys(
  db: ScrobbleStudioDB,
  rules: UserNormalizationRule[],
): Promise<number> {
  return db.transaction("rw", db.tracks, db.lovedTracks, async () => {
    const allTracks = await db.tracks.toArray();
    const updatedTracks: TrackDictRow[] = [];

    for (const t of allTracks) {
      const canon = canonicalizeTrack(t.artist, t.album, t.track, rules);
      if (
        canon.canonArtistKey !== t.canonArtistKey ||
        canon.canonAlbumKey !== t.canonAlbumKey ||
        canon.canonTrackKey !== t.canonTrackKey ||
        canon.displayArtist !== t.displayArtist ||
        canon.displayAlbum !== t.displayAlbum ||
        canon.displayTrack !== t.displayTrack ||
        canon.extractedEdition !== t.extractedEdition
      ) {
        updatedTracks.push({
          ...t,
          displayArtist: canon.displayArtist,
          displayAlbum: canon.displayAlbum,
          displayTrack: canon.displayTrack,
          canonArtistKey: canon.canonArtistKey,
          canonAlbumKey: canon.canonAlbumKey,
          canonTrackKey: canon.canonTrackKey,
          extractedEdition: canon.extractedEdition,
        });
      }
    }

    if (updatedTracks.length > 0) {
      await db.tracks.bulkPut(updatedTracks);
    }

    const allLoved = await db.lovedTracks.toArray();
    const keysToDelete: string[] = [];
    const lovedToPut: LovedTrackRow[] = [];

    for (const l of allLoved) {
      const canon = canonicalizeTrack(l.artist, "", l.track, rules);
      const nextKey = `${l.profileId}::${canon.canonArtistKey}\0${canon.canonTrackKey}`;
      if (
        nextKey !== l.key ||
        canon.canonArtistKey !== l.canonArtistKey ||
        canon.canonTrackKey !== l.canonTrackKey
      ) {
        keysToDelete.push(l.key);
        lovedToPut.push({
          ...l,
          key: nextKey,
          canonArtistKey: canon.canonArtistKey,
          canonTrackKey: canon.canonTrackKey,
        });
      }
    }

    if (keysToDelete.length > 0) {
      await db.lovedTracks.bulkDelete(keysToDelete);
    }
    if (lovedToPut.length > 0) {
      await db.lovedTracks.bulkPut(lovedToPut);
    }

    return updatedTracks.length;
  });
}

/**
 * Re-evaluates `PLAY_FLAGS.PROBABLE_DUP` across an existing profile when `dupWindowSec` changes.
 */
export async function recomputeDuplicateFlags(
  db: ScrobbleStudioDB,
  profileId: string,
  dupWindowSec: number,
): Promise<number> {
  const plays = await db.plays.where("profileId").equals(profileId).toArray();
  if (plays.length === 0) return 0;

  const uniqueTrackIds = Array.from(new Set(plays.map((p) => p.trackId)));
  const tracks = await db.tracks.bulkGet(uniqueTrackIds);
  const trackCanonById = new Map<number, string>();
  for (const tr of tracks) {
    if (tr?.id !== undefined) {
      trackCanonById.set(tr.id, `${tr.canonArtistKey}\0${tr.canonTrackKey}`);
    }
  }

  const sorted = [...plays].sort((a, b) => a.uts - b.uts || (a.id ?? 0) - (b.id ?? 0));
  const seenTrackTimes = new Map<string, number[]>();
  const changed: PlayRow[] = [];

  for (const p of sorted) {
    let nextFlags = p.flags & ~PLAY_FLAGS.PROBABLE_DUP;
    const isUntimed = (p.flags & PLAY_FLAGS.UNTIMESTAMPED) !== 0 || p.uts <= 0;

    if (!isUntimed && dupWindowSec > 0) {
      const cKey = trackCanonById.get(p.trackId);
      if (cKey) {
        const times = seenTrackTimes.get(cKey) ?? [];
        const isDup = times.some((t) => Math.abs(t - p.uts) <= dupWindowSec);
        if (isDup) nextFlags |= PLAY_FLAGS.PROBABLE_DUP;
        times.push(p.uts);
        seenTrackTimes.set(cKey, times);
      }
    }

    if (nextFlags !== p.flags) {
      changed.push({ ...p, flags: nextFlags });
    }
  }

  if (changed.length > 0) {
    const CHUNK = 5000;
    for (let i = 0; i < changed.length; i += CHUNK) {
      await db.plays.bulkPut(changed.slice(i, i + CHUNK));
    }
  }

  return changed.length;
}
