import type { ScrobbleStudioDB } from "@/core/storage/db";
import type { LovedTrackRow, PlayRow, SyncStateRow, TrackDictRow, UserNormalizationRule } from "@/core/domain/ledger";

export interface BackupEnvelope {
  schemaVersion: 1;
  exportedAt: number;
  profileId: string;
  syncState?: SyncStateRow;
  tracks: TrackDictRow[];
  plays: PlayRow[];
  lovedTracks: LovedTrackRow[];
  userRules: UserNormalizationRule[];
}

export async function buildBackupJson(db: ScrobbleStudioDB, profileId: string): Promise<string> {
  const plays = await db.plays.where("profileId").equals(profileId).toArray();
  const trackIds = Array.from(new Set(plays.map((p) => p.trackId)));
  const tracks = trackIds.length > 0 ? (await db.tracks.bulkGet(trackIds)).filter((t): t is TrackDictRow => Boolean(t)) : [];
  const lovedTracks = await db.lovedTracks.where("profileId").equals(profileId).toArray();
  const syncState = await db.syncStates.get(profileId);
  const userRules = await db.userRules.toArray();

  const envelope: BackupEnvelope = {
    schemaVersion: 1,
    exportedAt: Math.floor(Date.now() / 1000),
    profileId,
    syncState,
    tracks,
    plays,
    lovedTracks,
    userRules,
  };
  return JSON.stringify(envelope);
}

export async function gzipString(text: string): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  if (typeof CompressionStream !== "undefined") {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return bytes;
}

export async function gunzipToString(bytes: Uint8Array): Promise<string> {
  const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (isGzip && typeof DecompressionStream !== "undefined") {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream("gzip"));
    return await new Response(stream).text();
  }
  return new TextDecoder().decode(bytes);
}

export async function restoreBackupJson(db: ScrobbleStudioDB, jsonText: string): Promise<string> {
  const data = JSON.parse(jsonText) as BackupEnvelope;
  if (data.schemaVersion !== 1 || !data.profileId || !Array.isArray(data.plays)) {
    throw new Error("Invalid Scrobble Studio backup file");
  }

  await db.transaction("rw", db.tracks, db.plays, db.lovedTracks, db.syncStates, db.userRules, async () => {
    await db.plays.where("profileId").equals(data.profileId).delete();
    await db.lovedTracks.where("profileId").equals(data.profileId).delete();

    const oldToNewId = new Map<number, number>();
    const rawKeys = data.tracks.map((t) => t.rawKey);
    const existing = await db.tracks.where("rawKey").anyOf(rawKeys).toArray();
    const existingMap = new Map(existing.map((e) => [e.rawKey, e.id!]));

    const missing: TrackDictRow[] = [];
    for (const t of data.tracks) {
      const exId = existingMap.get(t.rawKey);
      if (exId !== undefined) {
        if (t.id !== undefined) oldToNewId.set(t.id, exId);
      } else {
        const { id: _oldId, ...rest } = t;
        missing.push(rest);
      }
    }

    if (missing.length > 0) {
      const newIds = (await db.tracks.bulkAdd(missing, { allKeys: true })) as number[];
      let mIdx = 0;
      for (const t of data.tracks) {
        if (!existingMap.has(t.rawKey) && t.id !== undefined) {
          oldToNewId.set(t.id, newIds[mIdx++]!);
        }
      }
    }

    const CHUNK = 5000;
    for (let i = 0; i < data.plays.length; i += CHUNK) {
      const slice = data.plays.slice(i, i + CHUNK).map((p) => {
        const { id: _id, ...rest } = p;
        return {
          ...rest,
          trackId: oldToNewId.get(p.trackId) ?? p.trackId,
        };
      });
      await db.plays.bulkAdd(slice);
    }

    if (data.lovedTracks.length > 0) await db.lovedTracks.bulkPut(data.lovedTracks);
    if (data.syncState) await db.syncStates.put(data.syncState);
    if (data.userRules.length > 0) await db.userRules.bulkPut(data.userRules);
  });

  return data.profileId;
}
