import { describe, expect, it } from "vitest";
import { ColumnarIndex } from "@/core/olap/columnar-engine";
import { SOURCE_ID, PLAY_FLAGS } from "@/core/domain/ledger";
import { buildCsvTsv } from "@/core/exporters/csv-tsv";
import { buildListenBrainzJsonl, buildNdjson } from "@/core/exporters/json-listenbrainz";
import { buildParquetBytes } from "@/core/exporters/parquet";
import { buildMarkdownReport, buildM3u8Playlist } from "@/core/exporters/markdown-playlist";
import { buildSqliteBytes, buildXlsxBytes } from "@/core/exporters/xlsx-sqlite";
import { buildBackupJson, gunzipToString, gzipString, restoreBackupJson } from "@/core/exporters/backup-gz";
import { ScrobbleStudioDB, upsertPlayBatch } from "@/core/storage/db";
import path from "node:path";

describe("core/exporters", () => {
  const dict = [
    {
      id: 1,
      rawKey: "高中正義\0Pacific\0東京LOVER",
      artist: "高中正義",
      album: "Pacific",
      track: "東京LOVER",
      canonArtistKey: "高中正義",
      canonAlbumKey: "pacific",
      canonTrackKey: "東京lover",
      artistMbid: "mbid-a1",
    },
    {
      id: 2,
      rawKey: 'Żabson\0"Quote, Album"\0Księżniczki (2024 Remaster)',
      artist: "Żabson",
      album: '"Quote, Album"',
      track: "Księżniczki (2024 Remaster)",
      canonArtistKey: "zabson",
      canonAlbumKey: "quote album",
      canonTrackKey: "ksiezniczki",
      extractedEdition: "2024 Remaster",
    },
  ];

  const plays = [
    { id: 1, profileId: "lastfm:demo_listener", uts: 1700000100, trackId: 1, sourceId: SOURCE_ID.lastfm, flags: PLAY_FLAGS.LOVED },
    { id: 2, profileId: "lastfm:demo_listener", uts: 1700000400, trackId: 2, sourceId: SOURCE_ID.lastfm, flags: 0 },
  ];

  const index = ColumnarIndex.fromRows(plays, dict, []);

  it("exports RFC 4180 CSV with UTF-8 BOM, CJK/Polish chars, and exact UTC+IANA timestamps", () => {
    const csv = buildCsvTsv(index, {
      format: "csv",
      scope: "all",
      includeCanonicalColumns: true,
      includeBom: true,
      timezone: "Europe/Warsaw",
      viewMode: "canonical",
      excludeDuplicates: false,
    });

    expect(csv.startsWith("\uFEFFuts,utc_iso,local_iso,timezone")).toBe(true);
    expect(csv).toContain("高中正義");
    expect(csv).toContain("東京LOVER");
    expect(csv).toContain('"""Quote, Album"""');
    expect(csv).toContain("2024 Remaster");
    expect(csv).toContain("Europe/Warsaw");
  });

  it("exports valid ListenBrainz JSONL & NDJSON", () => {
    const lb = buildListenBrainzJsonl(index, {
      format: "listenbrainz",
      scope: "all",
      includeCanonicalColumns: false,
      includeBom: false,
      timezone: "UTC",
      viewMode: "raw",
      excludeDuplicates: false,
    });
    const lines = lb.trim().split("\n");
    expect(lines).toHaveLength(2);
    const first = JSON.parse(lines[0]!) as Record<string, unknown>;
    const second = JSON.parse(lines[1]!) as Record<string, unknown>;
    expect(first.listened_at).toBe(1700000400);
    expect(second.listened_at).toBe(1700000100);
    expect((second.track_metadata as Record<string, unknown>).artist_name).toBe("高中正義");

    const ndjson = buildNdjson(index, {
      format: "ndjson",
      scope: "all",
      includeCanonicalColumns: true,
      includeBom: false,
      timezone: "UTC",
      viewMode: "canonical",
      excludeDuplicates: false,
    });
    expect(ndjson.trim().split("\n")).toHaveLength(2);
  });

  it("exports valid binary Apache Parquet with PAR1 magic bytes", async () => {
    const buf = await buildParquetBytes(index, {
      format: "parquet",
      scope: "all",
      includeCanonicalColumns: true,
      includeBom: false,
      timezone: "UTC",
      viewMode: "canonical",
      excludeDuplicates: false,
    });
    const bytes = new Uint8Array(buf);
    const head = String.fromCharCode(...bytes.slice(0, 4));
    const tail = String.fromCharCode(...bytes.slice(-4));
    expect(head).toBe("PAR1");
    expect(tail).toBe("PAR1");
  });

  it("exports Obsidian Markdown and M3U8 playlists", () => {
    const md = buildMarkdownReport(index, "demo_listener", {
      format: "markdown",
      scope: "all",
      includeCanonicalColumns: true,
      includeBom: false,
      timezone: "Europe/Warsaw",
      viewMode: "canonical",
      excludeDuplicates: true,
    });
    expect(md).toContain("username: demo_listener");
    expect(md).toContain("高中正義");

    const m3u = buildM3u8Playlist(index, {
      format: "m3u8",
      scope: "all",
      includeCanonicalColumns: false,
      includeBom: false,
      timezone: "UTC",
      viewMode: "canonical",
      excludeDuplicates: true,
    });
    expect(m3u.startsWith("#EXTM3U")).toBe(true);
    expect(m3u).toContain("高中正義 - 東京LOVER");
  });

  it("exports valid XLSX (PK header) and SQLite .db (SQLite format 3 header)", async () => {
    const xlsxBytes = await buildXlsxBytes(index, {
      format: "xlsx",
      scope: "all",
      includeCanonicalColumns: true,
      includeBom: false,
      timezone: "Europe/Warsaw",
      viewMode: "canonical",
      excludeDuplicates: true,
    });
    expect(String.fromCharCode(xlsxBytes[0]!, xlsxBytes[1]!)).toBe("PK");

    const wasmPath = path.resolve(process.cwd(), "public/wasm/sql-wasm.wasm");
    const sqliteBytes = await buildSqliteBytes(
      index,
      {
        format: "sqlite",
        scope: "all",
        includeCanonicalColumns: true,
        includeBom: false,
        timezone: "UTC",
        viewMode: "canonical",
        excludeDuplicates: true,
      },
      wasmPath,
    );
    const header = new TextDecoder().decode(sqliteBytes.slice(0, 15));
    expect(header).toBe("SQLite format 3");
  });

  it("round-trips gzipped backup JSON losslessly", async () => {
    const db1 = new ScrobbleStudioDB("backup_src_db");
    await upsertPlayBatch(db1, "lastfm:demo_listener", SOURCE_ID.lastfm, [
      {
        uts: 1700000100,
        artist: "高中正義",
        album: "Pacific",
        track: "東京LOVER",
        isUntimestamped: false,
      },
    ]);
    const json = await buildBackupJson(db1, "lastfm:demo_listener");
    const gz = await gzipString(json);
    const restoredText = await gunzipToString(gz);

    const db2 = new ScrobbleStudioDB("backup_dst_db");
    const pid = await restoreBackupJson(db2, restoredText);
    expect(pid).toBe("lastfm:demo_listener");
    const plays = await db2.plays.where("profileId").equals("lastfm:demo_listener").toArray();
    expect(plays).toHaveLength(1);
    const tracks = await db2.tracks.toArray();
    expect(tracks[0]?.artist).toBe("高中正義");
  });
});
