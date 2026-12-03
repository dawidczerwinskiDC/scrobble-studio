import type { ExportOptions } from "@/core/domain/ledger";
import type { ColumnarIndex } from "@/core/olap/columnar-engine";
import { iterateExportRows } from "./export-helpers";

export function buildJsonExport(index: ColumnarIndex, options: ExportOptions): string {
  const rows = Array.from(iterateExportRows(index, options)).map((r) => {
    if (options.includeCanonicalColumns) return r;
    const { canon_artist: _ca, canon_album: _cal, canon_track: _ct, edition: _ed, ...rest } = r;
    return rest;
  });
  return JSON.stringify(rows, null, 2);
}

export function buildNdjson(index: ColumnarIndex, options: ExportOptions): string {
  const chunks: string[] = [];
  for (const r of iterateExportRows(index, options)) {
    if (options.includeCanonicalColumns) {
      chunks.push(JSON.stringify(r));
    } else {
      const { canon_artist: _ca, canon_album: _cal, canon_track: _ct, edition: _ed, ...rest } = r;
      chunks.push(JSON.stringify(rest));
    }
  }
  return chunks.join("\n");
}

/**
 * Exports standard ListenBrainz import JSONL schema (`listened_at` + `track_metadata`).
 * Omits untimestamped pre-2005 rows since ListenBrainz requires valid Unix timestamps.
 */
export function buildListenBrainzJsonl(index: ColumnarIndex, options: ExportOptions): string {
  const lines: string[] = [];
  for (const r of iterateExportRows(index, options)) {
    if (r.is_untimestamped || r.uts <= 0) continue;
    const additionalInfo: Record<string, unknown> = {
      submission_client: "Scrobble Studio",
      source: r.source,
    };
    if (r.artist_mbid) additionalInfo.artist_mbids = [r.artist_mbid];
    if (r.album_mbid) additionalInfo.release_mbid = r.album_mbid;
    if (r.track_mbid) additionalInfo.recording_mbid = r.track_mbid;
    if (r.ms_played > 0) additionalInfo.duration_ms = r.ms_played;

    lines.push(
      JSON.stringify({
        listened_at: r.uts,
        track_metadata: {
          artist_name: r.artist,
          track_name: r.track,
          ...(r.album ? { release_name: r.album } : {}),
          additional_info: additionalInfo,
        },
      }),
    );
  }
  return lines.join("\n");
}
