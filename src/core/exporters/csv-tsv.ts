import type { ExportOptions } from "@/core/domain/ledger";
import type { ColumnarIndex } from "@/core/olap/columnar-engine";
import { iterateExportRows } from "./export-helpers";

function escapeCell(value: string | number | boolean, sep: "," | "\t"): string {
  const s = String(value);
  if (sep === "\t") {
    return s.replace(/[\t\r\n]/g, " ");
  }
  if (s.includes(",") || s.includes('"') || s.includes("\n") || s.includes("\r")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildCsvTsv(index: ColumnarIndex, options: ExportOptions): string {
  const sep: "," | "\t" = options.format === "tsv" ? "\t" : ",";
  const baseHeaders = [
    "uts",
    "utc_iso",
    "local_iso",
    "timezone",
    "artist",
    "album",
    "track",
    "artist_mbid",
    "album_mbid",
    "track_mbid",
    "loved",
    "source",
    "ms_played",
    "is_untimestamped",
    "is_probable_duplicate",
  ];
  const headers = options.includeCanonicalColumns
    ? [...baseHeaders, "canon_artist", "canon_album", "canon_track", "edition"]
    : baseHeaders;

  const lines: string[] = [headers.join(sep)];

  for (const row of iterateExportRows(index, options)) {
    const baseCols = [
      row.uts,
      row.utc_iso,
      row.local_iso,
      row.timezone,
      row.artist,
      row.album,
      row.track,
      row.artist_mbid,
      row.album_mbid,
      row.track_mbid,
      row.loved,
      row.source,
      row.ms_played,
      row.is_untimestamped,
      row.is_probable_duplicate,
    ];
    const cols = options.includeCanonicalColumns
      ? [...baseCols, row.canon_artist, row.canon_album, row.canon_track, row.edition]
      : baseCols;

    lines.push(cols.map((c) => escapeCell(c, sep)).join(sep));
  }

  const body = lines.join("\r\n");
  return options.includeBom ? `\uFEFF${body}` : body;
}
