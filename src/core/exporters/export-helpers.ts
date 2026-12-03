import { PLAY_FLAGS, SOURCE_LABELS, type ExportOptions, type SourceId } from "@/core/domain/ledger";
import { formatUtcIso, getLocalDateParts } from "@/core/i18n/format";
import type { ColumnarIndex } from "@/core/olap/columnar-engine";

export interface ExportRow {
  uts: number;
  utc_iso: string;
  local_iso: string;
  timezone: string;
  artist: string;
  album: string;
  track: string;
  canon_artist: string;
  canon_album: string;
  canon_track: string;
  edition: string;
  artist_mbid: string;
  album_mbid: string;
  track_mbid: string;
  loved: boolean;
  source: string;
  ms_played: number;
  is_untimestamped: boolean;
  is_probable_duplicate: boolean;
}

export function* iterateExportRows(
  index: ColumnarIndex,
  options: ExportOptions,
): Generator<ExportRow> {
  const indices =
    options.scope === "filtered"
      ? index.getFilteredIndices({
          viewMode: options.viewMode,
          excludeDuplicates: options.excludeDuplicates,
          includeUntimestamped: options.includeUntimestamped ?? false,
          timezone: options.timezone,
          fromUts: options.fromUts,
          toUts: options.toUts,
          lovedOnly: options.lovedOnly,
          search: options.search,
        })
      : options.scope === "delta"
        ? index.getFilteredIndices({
            viewMode: options.viewMode,
            excludeDuplicates: false,
            includeUntimestamped: false,
            timezone: options.timezone,
            fromUts: options.fromUts ?? 0,
            toUts: options.toUts,
          })
        : Array.from({ length: index.length }, (_, i) => i);

  for (const i of indices) {
    const tr = index.trackMap.get(index.trackId[i]!);
    if (!tr) continue;
    const uts = index.uts[i]!;
    const flags = index.flags[i]!;
    const sourceId = index.sourceId[i]! as SourceId;
    const isUntimestamped = (flags & PLAY_FLAGS.UNTIMESTAMPED) !== 0 || uts === 0;

    yield {
      uts,
      utc_iso: isUntimestamped ? "" : formatUtcIso(uts),
      local_iso: isUntimestamped ? "" : getLocalDateParts(uts, options.timezone).isoDateTime,
      timezone: options.timezone,
      artist: tr.artist,
      album: tr.album,
      track: tr.track,
      canon_artist: tr.canonArtistKey,
      canon_album: tr.canonAlbumKey,
      canon_track: tr.canonTrackKey,
      edition: tr.extractedEdition ?? "",
      artist_mbid: tr.artistMbid ?? "",
      album_mbid: tr.albumMbid ?? "",
      track_mbid: tr.trackMbid ?? "",
      loved: (flags & PLAY_FLAGS.LOVED) !== 0,
      source: SOURCE_LABELS[sourceId] ?? "unknown",
      ms_played: index.msPlayed[i] ?? 0,
      is_untimestamped: isUntimestamped,
      is_probable_duplicate: (flags & PLAY_FLAGS.PROBABLE_DUP) !== 0,
    };
  }
}
