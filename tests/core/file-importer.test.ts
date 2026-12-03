import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseImportedTextFile } from "@/core/ingestion/file-importer";
import { gunzipToString, restoreBackupJson } from "@/core/exporters/backup-gz";
import { ScrobbleStudioDB } from "@/core/storage/db";
import { ColumnarIndex } from "@/core/olap/columnar-engine";

describe("ingestion/file-importer", () => {
  it("parses RFC 4180 CSV and TSV with CJK, Polish diacritics, and untimestamped rows", async () => {
    const csv = [
      "uts,artist,album,track,ms_played",
      '1700000100,高中正義,"Pacific, Deluxe",東京LOVER,245000',
      "0,Żabson,Ziomalski Mixtape,Księżniczki,",
    ].join("\n");

    const csvItems = await parseImportedTextFile("history.csv", csv);
    expect(csvItems).toHaveLength(2);
    expect(csvItems[0]).toMatchObject({
      uts: 1700000100,
      artist: "高中正義",
      album: "Pacific, Deluxe",
      track: "東京LOVER",
      msPlayed: 245000,
      isUntimestamped: false,
    });
    expect(csvItems[1]).toMatchObject({
      uts: 0,
      artist: "Żabson",
      track: "Księżniczki",
      isUntimestamped: true,
    });

    const tsv = "artist\talbum\ttrack\tuts\nDaniel Johnston\tHi, How Are You\tWalking The Cow\t1700000500\n";
    const tsvItems = await parseImportedTextFile("export.tsv", tsv);
    expect(tsvItems).toHaveLength(1);
    expect(tsvItems[0]?.track).toBe("Walking The Cow");
  });

  it("flattens nested mainstream.ghan.nl JSON pages and ListenBrainz JSONL", async () => {
    const ghanNested = JSON.stringify([
      [
        {
          artist: { "#text": "George Harrison", mbid: "a1" },
          album: { "#text": "All Things Must Pass" },
          name: "My Sweet Lord",
          date: { uts: "1700000100" },
        },
      ],
      {
        tracks: [
          {
            artist: { name: "杏里" },
            album: { "#text": "TIMELY!!" },
            name: "だが、しかし",
            date: { uts: "1700000200" },
          },
        ],
      },
    ]);

    const jsonItems = await parseImportedTextFile("lastfm.json", ghanNested);
    expect(jsonItems).toHaveLength(2);
    expect(jsonItems[0]?.artist).toBe("George Harrison");
    expect(jsonItems[1]?.track).toBe("だが、しかし");

    const lbJsonl = [
      JSON.stringify({
        listened_at: 1700000900,
        track_metadata: {
          artist_name: "The Beatles",
          track_name: "Norwegian Wood",
          release_name: "Rubber Soul",
          additional_info: { recording_mbid: "rec-1", duration_ms: 125000 },
        },
      }),
      "{malformed-line}",
    ].join("\n");

    const lbItems = await parseImportedTextFile("listens.jsonl", lbJsonl);
    expect(lbItems).toHaveLength(1);
    expect(lbItems[0]).toMatchObject({
      uts: 1700000900,
      artist: "The Beatles",
      track: "Norwegian Wood",
      trackMbid: "rec-1",
      msPlayed: 125000,
    });
  });

  it("loads public/demo/sample-demo.scrobble-backup.json.gz cleanly and unifies My Sweet Lord", async () => {
    const gzPath = path.resolve(process.cwd(), "public/demo/sample-demo.scrobble-backup.json.gz");
    const gzBytes = new Uint8Array(readFileSync(gzPath));
    const jsonText = await gunzipToString(gzBytes);
    const db = new ScrobbleStudioDB(`demo_test_${Math.random().toString(36).slice(2)}`);
    const profileId = await restoreBackupJson(db, jsonText);

    const plays = await db.plays.where("profileId").equals(profileId).toArray();
    const tracks = await db.tracks.toArray();
    const loved = await db.lovedTracks.where("profileId").equals(profileId).toArray();

    expect(plays.length).toBeGreaterThan(1000);
    const idx = ColumnarIndex.fromRows(plays, tracks, loved);
    const report = idx.getBentoPeriodReport("all", {
      viewMode: "canonical",
      excludeDuplicates: true,
      includeUntimestamped: false,
      timezone: "Europe/Warsaw",
    });

    expect(report.tracks.top[0]?.name).toBe("My Sweet Lord");
    expect(report.tracks.top[0]?.count).toBe(85);
  });
});
