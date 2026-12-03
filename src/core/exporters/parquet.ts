import type { ExportOptions } from "@/core/domain/ledger";
import type { ColumnarIndex } from "@/core/olap/columnar-engine";
import { iterateExportRows } from "./export-helpers";

export async function buildParquetBytes(
  index: ColumnarIndex,
  options: ExportOptions,
): Promise<ArrayBuffer> {
  const { parquetWriteBuffer } = await import("hyparquet-writer");

  const uts: bigint[] = [];
  const utcIso: string[] = [];
  const localIso: string[] = [];
  const artist: string[] = [];
  const album: string[] = [];
  const track: string[] = [];
  const source: string[] = [];
  const loved: boolean[] = [];
  const canonArtist: string[] = [];
  const canonTrack: string[] = [];
  const edition: string[] = [];

  for (const r of iterateExportRows(index, options)) {
    uts.push(BigInt(r.uts));
    utcIso.push(r.utc_iso);
    localIso.push(r.local_iso);
    artist.push(r.artist);
    album.push(r.album);
    track.push(r.track);
    source.push(r.source);
    loved.push(r.loved);
    if (options.includeCanonicalColumns) {
      canonArtist.push(r.canon_artist);
      canonTrack.push(r.canon_track);
      edition.push(r.edition);
    }
  }

  const columnData = [
    { name: "uts", data: uts, type: "INT64" as const },
    { name: "utc_iso", data: utcIso, type: "BYTE_ARRAY" as const, converted_type: "UTF8" as const },
    { name: "local_iso", data: localIso, type: "BYTE_ARRAY" as const, converted_type: "UTF8" as const },
    { name: "artist", data: artist, type: "BYTE_ARRAY" as const, converted_type: "UTF8" as const },
    { name: "album", data: album, type: "BYTE_ARRAY" as const, converted_type: "UTF8" as const },
    { name: "track", data: track, type: "BYTE_ARRAY" as const, converted_type: "UTF8" as const },
    { name: "source", data: source, type: "BYTE_ARRAY" as const, converted_type: "UTF8" as const },
    { name: "loved", data: loved, type: "BOOLEAN" as const },
    ...(options.includeCanonicalColumns
      ? [
          { name: "canon_artist", data: canonArtist, type: "BYTE_ARRAY" as const, converted_type: "UTF8" as const },
          { name: "canon_track", data: canonTrack, type: "BYTE_ARRAY" as const, converted_type: "UTF8" as const },
          { name: "edition", data: edition, type: "BYTE_ARRAY" as const, converted_type: "UTF8" as const },
        ]
      : []),
  ];

  return parquetWriteBuffer({ columnData });
}
