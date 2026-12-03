import Papa from "papaparse";
import type { IngestedScrobbleItem } from "./lastfm-client";

export interface ImportedFilePayload {
  kind: "scrobbles" | "backup_gz";
  profileName?: string;
  items?: IngestedScrobbleItem[];
  rawText?: string;
}

function parseTimestamp(row: Record<string, unknown>): number {
  const utsCandidate = row.uts ?? row.listened_at ?? row.timestamp ?? row.unix_ts;
  if (utsCandidate !== undefined && utsCandidate !== null && String(utsCandidate).trim() !== "") {
    const n = Number(utsCandidate);
    if (Number.isFinite(n)) {
      return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n);
    }
  }
  const isoCandidate = row.utc_iso ?? row.utc_time ?? row.date ?? row.ts;
  if (typeof isoCandidate === "string" && isoCandidate.trim()) {
    const parsed = Date.parse(isoCandidate);
    if (Number.isFinite(parsed)) return Math.floor(parsed / 1000);
  }
  return 0;
}

function mapObjectRow(row: Record<string, unknown>): IngestedScrobbleItem | null {
  // ListenBrainz JSONL row
  if (row.track_metadata && typeof row.track_metadata === "object") {
    const meta = row.track_metadata as Record<string, unknown>;
    const info = (meta.additional_info ?? {}) as Record<string, unknown>;
    const artist = String(meta.artist_name ?? "").trim();
    const track = String(meta.track_name ?? "").trim();
    const album = String(meta.release_name ?? "").trim();
    if (!artist || !track) return null;
    const uts = Number(row.listened_at ?? 0);
    return {
      uts: Number.isFinite(uts) && uts > 0 ? Math.floor(uts) : 0,
      artist,
      album,
      track,
      artistMbid: Array.isArray(info.artist_mbids) ? String(info.artist_mbids[0] ?? "") || undefined : undefined,
      albumMbid: typeof info.release_mbid === "string" ? info.release_mbid || undefined : undefined,
      trackMbid: typeof info.recording_mbid === "string" ? info.recording_mbid || undefined : undefined,
      msPlayed: typeof info.duration_ms === "number" ? info.duration_ms : undefined,
      isUntimestamped: !Number.isFinite(uts) || uts <= 0,
    };
  }

  // Raw Last.fm API track object (e.g., mainstream.ghan.nl JSON export)
  if (row.artist && typeof row.artist === "object" && row.name) {
    const artist = String((row.artist as Record<string, unknown>)["#text"] ?? (row.artist as Record<string, unknown>).name ?? "").trim();
    const album = String((row.album as Record<string, unknown> | undefined)?.["#text"] ?? "").trim();
    const track = String(row.name ?? "").trim();
    if (!artist || !track) return null;
    const uts = Number((row.date as Record<string, unknown> | undefined)?.uts ?? 0);
    return {
      uts: Number.isFinite(uts) && uts > 0 ? Math.floor(uts) : 0,
      artist,
      album,
      track,
      artistMbid: typeof (row.artist as Record<string, unknown>).mbid === "string" ? String((row.artist as Record<string, unknown>).mbid) || undefined : undefined,
      albumMbid: typeof (row.album as Record<string, unknown> | undefined)?.mbid === "string" ? String((row.album as Record<string, unknown>).mbid) || undefined : undefined,
      trackMbid: typeof row.mbid === "string" ? row.mbid || undefined : undefined,
      isUntimestamped: !Number.isFinite(uts) || uts <= 0,
    };
  }

  // Flat CSV / JSON object (Scrobble Studio, ghan.nl CSV, lastfm-to-csv)
  const artist = String(row.artist ?? row.Artist ?? row.artist_name ?? "").trim();
  const track = String(row.track ?? row.Track ?? row.track_name ?? row.name ?? "").trim();
  const album = String(row.album ?? row.Album ?? row.release_name ?? "").trim();
  if (!artist || !track) return null;

  const uts = parseTimestamp(row);
  const msPlayed = Number(row.ms_played ?? row.duration_ms ?? 0);
  return {
    uts,
    artist,
    album,
    track,
    artistMbid: typeof row.artist_mbid === "string" ? row.artist_mbid || undefined : undefined,
    albumMbid: typeof row.album_mbid === "string" ? row.album_mbid || undefined : undefined,
    trackMbid: typeof row.track_mbid === "string" ? row.track_mbid || undefined : undefined,
    msPlayed: Number.isFinite(msPlayed) && msPlayed > 0 ? msPlayed : undefined,
    isUntimestamped: uts <= 0,
  };
}

export async function parseImportedTextFile(
  fileName: string,
  text: string,
): Promise<IngestedScrobbleItem[]> {
  const lower = fileName.toLowerCase();

  if (lower.endsWith(".csv") || lower.endsWith(".tsv")) {
    const parsed = Papa.parse<Record<string, unknown>>(text, {
      header: true,
      skipEmptyLines: true,
    });
    const items: IngestedScrobbleItem[] = [];
    for (const row of parsed.data) {
      const mapped = mapObjectRow(row);
      if (mapped) items.push(mapped);
    }
    return items;
  }

  // JSON or NDJSON/JSONL (including nested arrays exported by mainstream.ghan.nl)
  const trimmed = text.trim();
  if (!trimmed) return [];

  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const flatRows: Array<Record<string, unknown>> = [];
      const flatten = (node: unknown) => {
        if (Array.isArray(node)) {
          for (const el of node) flatten(el);
        } else if (node && typeof node === "object") {
          const obj = node as Record<string, unknown>;
          if (Array.isArray(obj.tracks)) flatten(obj.tracks);
          else if (Array.isArray(obj.scrobbles)) flatten(obj.scrobbles);
          else flatRows.push(obj);
        }
      };
      flatten(parsed);
      return flatRows.map(mapObjectRow).filter((x): x is IngestedScrobbleItem => x !== null);
    } catch {
      // Fall through to NDJSON/JSONL line-by-line parsing
    }
  }

  const items: IngestedScrobbleItem[] = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const l = line.trim();
    if (!l) continue;
    try {
      const obj = JSON.parse(l) as Record<string, unknown>;
      const mapped = mapObjectRow(obj);
      if (mapped) items.push(mapped);
    } catch {
      // Skip malformed line
    }
  }
  return items;
}
