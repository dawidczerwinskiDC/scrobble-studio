import type { ExportOptions, OlapFilter } from "@/core/domain/ledger";
import type { ColumnarIndex } from "@/core/olap/columnar-engine";
import { iterateExportRows } from "./export-helpers";

export function buildMarkdownReport(
  index: ColumnarIndex,
  username: string,
  options: ExportOptions,
): string {
  const filter: OlapFilter = {
    viewMode: options.viewMode,
    excludeDuplicates: options.excludeDuplicates,
    includeUntimestamped: true,
    timezone: options.timezone,
    lovedOnly: options.lovedOnly,
    search: options.search,
  };
  const stats = index.getOverviewStats(filter);
  const topArtists = index.getRankedEntities("artist", "scrobbles", filter, 15, 0).items;
  const topAlbums = index.getRankedEntities("album", "scrobbles", filter, 15, 0).items;
  const topTracks = index.getRankedEntities("track", "scrobbles", filter, 15, 0).items;

  const lines = [
    "---",
    `username: ${username}`,
    `generated_at: ${new Date().toISOString()}`,
    `view_mode: ${options.viewMode}`,
    `total_plays: ${stats.totalPlays}`,
    `unique_artists: ${stats.uniqueArtists}`,
    `unique_albums: ${stats.uniqueAlbums}`,
    `unique_tracks: ${stats.uniqueTracks}`,
    "---",
    "",
    `# Listening Report — ${username}`,
    "",
    `- **Plays:** ${stats.totalPlays} (Raw: ${stats.rawPlays})`,
    `- **Artists:** ${stats.uniqueArtists} | **Albums:** ${stats.uniqueAlbums} | **Tracks:** ${stats.uniqueTracks}`,
    `- **Active Days:** ${stats.activeDays} | **Longest Streak:** ${stats.longestDayStreak} days`,
    "",
    "## Top Artists",
    "| # | Artist | Plays | Days |",
    "| ---: | :--- | ---: | ---: |",
    ...topArtists.map((a, i) => `| ${i + 1} | ${a.name.replace(/\|/g, "\\|")} | ${a.count} | ${a.separateDays} |`),
    "",
    "## Top Albums",
    "| # | Album | Artist | Plays |",
    "| ---: | :--- | :--- | ---: |",
    ...topAlbums.map(
      (a, i) =>
        `| ${i + 1} | ${a.name.replace(/\|/g, "\\|")} | ${(a.subtitle ?? "").replace(/\|/g, "\\|")} | ${a.count} |`,
    ),
    "",
    "## Top Tracks",
    "| # | Track | Artist | Plays |",
    "| ---: | :--- | :--- | ---: |",
    ...topTracks.map(
      (t, i) =>
        `| ${i + 1} | ${t.name.replace(/\|/g, "\\|")} | ${(t.subtitle ?? "").replace(/\|/g, "\\|")} | ${t.count} |`,
    ),
    "",
  ];
  return lines.join("\n");
}

export function buildM3u8Playlist(index: ColumnarIndex, options: ExportOptions): string {
  const seen = new Set<string>();
  const lines = ["#EXTM3U"];
  for (const r of iterateExportRows(index, options)) {
    const key = `${r.canon_artist}\0${r.canon_track}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const dur = r.ms_played > 0 ? Math.round(r.ms_played / 1000) : -1;
    lines.push(`#EXTINF:${dur},${r.artist} - ${r.track}`);
    lines.push(`${r.artist} - ${r.track}`);
  }
  return lines.join("\n");
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildXspfPlaylist(
  index: ColumnarIndex,
  title: string,
  options: ExportOptions,
): string {
  const seen = new Set<string>();
  const tracksXml: string[] = [];
  for (const r of iterateExportRows(index, options)) {
    const key = `${r.canon_artist}\0${r.canon_track}`;
    if (seen.has(key)) continue;
    seen.add(key);
    tracksXml.push(
      `    <track>\n      <title>${escapeXml(r.track)}</title>\n      <creator>${escapeXml(r.artist)}</creator>${r.album ? `\n      <album>${escapeXml(r.album)}</album>` : ""}\n    </track>`,
    );
  }
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<playlist version="1" xmlns="http://xspf.org/ns/0/">',
    `  <title>${escapeXml(title)}</title>`,
    "  <trackList>",
    ...tracksXml,
    "  </trackList>",
    "</playlist>",
  ].join("\n");
}
