import { describe, expect, it, beforeEach } from "vitest";
import {
  ScrobbleStudioDB,
  clearProfileData,
  recomputeCanonicalKeys,
  recomputeDuplicateFlags,
  saveLovedTracks,
  upsertPlayBatch,
} from "@/core/storage/db";
import { ColumnarIndex } from "@/core/olap/columnar-engine";
import { PLAY_FLAGS, SOURCE_ID } from "@/core/domain/ledger";
import type { UserNormalizationRule } from "@/core/domain/ledger";
import { getLocalDateParts } from "@/core/i18n/format";

describe("storage/db + olap/columnar-engine", () => {
  let db: ScrobbleStudioDB;
  const profileId = "lastfm:demo_listener";

  beforeEach(async () => {
    db = new ScrobbleStudioDB(`test_db_${Math.random().toString(36).slice(2)}`);
    await clearProfileData(db, profileId);
  });

  it("deduplicates tracks dictionary, handles idempotent re-syncs, renders clean canonical display names, and flags <=45s duplicates", async () => {
    const batch = [
      {
        uts: 1700000100,
        artist: "George Harrison",
        album: "All Things Must Pass (2014 Remaster)",
        track: "My Sweet Lord (2014 Remaster)",
        isUntimestamped: false,
      },
      {
        uts: 1700000120, // 20s later -> probable duplicate
        artist: "George Harrison",
        album: "All Things Must Pass",
        track: "My Sweet Lord - 2014 Remaster",
        isUntimestamped: false,
      },
      {
        uts: 1700000500,
        artist: "George Harrison",
        album: "All Things Must Pass",
        track: "My Sweet Lord - 2014 Remaster",
        isUntimestamped: false,
      },
      {
        uts: 1700001000,
        artist: "Daniel Johnston",
        album: "Hi, How Are You",
        track: "True Love Will Find You in the End",
        isUntimestamped: false,
      },
    ];

    await upsertPlayBatch(db, profileId, SOURCE_ID.lastfm, batch, [], 45);
    await upsertPlayBatch(db, profileId, SOURCE_ID.lastfm, batch, [], 45);

    const plays = await db.plays.where("profileId").equals(profileId).toArray();
    const tracks = await db.tracks.toArray();
    expect(plays).toHaveLength(4);
    expect(tracks).toHaveLength(3);

    const dupPlays = plays.filter((p) => (p.flags & PLAY_FLAGS.PROBABLE_DUP) !== 0);
    expect(dupPlays).toHaveLength(1);
    expect(dupPlays[0]?.uts).toBe(1700000120);

    const idx = ColumnarIndex.fromRows(plays, tracks, []);
    const canonReport = idx.getBentoPeriodReport("all", {
      viewMode: "canonical",
      excludeDuplicates: true,
      includeUntimestamped: false,
      timezone: "Europe/Warsaw",
    });
    expect(canonReport.totalPlays).toBe(3); // 2 My Sweet Lord + 1 Daniel Johnston
    expect(canonReport.tracks.top[0]?.name).toBe("My Sweet Lord");
    expect(canonReport.albums.top[0]?.name).toBe("All Things Must Pass");

    const merged = idx.getMergedRemasterSamples({
      viewMode: "canonical",
      excludeDuplicates: true,
      includeUntimestamped: false,
      timezone: "Europe/Warsaw",
    });
    expect(merged[0]?.displayName).toBe("My Sweet Lord");
    expect(merged[0]?.variants.length).toBe(2);

    const rawReport = idx.getBentoPeriodReport("all", {
      viewMode: "raw",
      excludeDuplicates: false,
      includeUntimestamped: true,
      timezone: "Europe/Warsaw",
    });
    expect(rawReport.totalPlays).toBe(4);
    expect(rawReport.tracks.totalUnique).toBe(3);
  });

  it("handles mixed uts=0 and timestamped plays without dropping repeated untimestamped plays or corrupting re-syncs", async () => {
    const mixedBatch = [
      { uts: 0, artist: "Legacy", album: "Old LP", track: "Track A", isUntimestamped: true },
      { uts: 0, artist: "Legacy", album: "Old LP", track: "Track A", isUntimestamped: true },
      { uts: 1700000100, artist: "Modern", album: "New LP", track: "Track B", isUntimestamped: false },
    ];

    const first = await upsertPlayBatch(db, profileId, SOURCE_ID.lastfm, mixedBatch, [], 45);
    expect(first.inserted).toBe(3);

    const second = await upsertPlayBatch(db, profileId, SOURCE_ID.lastfm, mixedBatch, [], 45);
    expect(second.inserted).toBe(0);

    const plays = await db.plays.where("profileId").equals(profileId).toArray();
    expect(plays).toHaveLength(3);
    expect(plays.filter((p) => p.uts === 0)).toHaveLength(2);
  });

  it("recomputes duplicate flags cleanly when dupWindowSec changes", async () => {
    await upsertPlayBatch(
      db,
      profileId,
      SOURCE_ID.lastfm,
      [
        { uts: 1700000100, artist: "A", album: "AL", track: "T", isUntimestamped: false },
        { uts: 1700000160, artist: "A", album: "AL", track: "T", isUntimestamped: false }, // +60s
      ],
      [],
      45,
    );

    expect((await db.plays.toArray()).filter((p) => (p.flags & PLAY_FLAGS.PROBABLE_DUP) !== 0)).toHaveLength(0);

    await recomputeDuplicateFlags(db, profileId, 90);
    expect((await db.plays.toArray()).filter((p) => (p.flags & PLAY_FLAGS.PROBABLE_DUP) !== 0)).toHaveLength(1);

    await recomputeDuplicateFlags(db, profileId, 0);
    expect((await db.plays.toArray()).filter((p) => (p.flags & PLAY_FLAGS.PROBABLE_DUP) !== 0)).toHaveLength(0);
  });

  it("remaps both tracks dictionary and lovedTracks when user rules change", async () => {
    const tracks = Array.from({ length: 1000 }, (_, i) => ({
      uts: 1700000000 + i * 200,
      artist: i === 0 ? "Artist Alias" : `Artist ${i % 250}`,
      album: `Album ${i % 400}`,
      track: `Track ${i}`,
      isUntimestamped: false,
    }));
    await upsertPlayBatch(db, profileId, SOURCE_ID.lastfm, tracks, [], 45);
    await saveLovedTracks(db, profileId, [{ artist: "Artist Alias", track: "Track 0", lovedUts: 1700000000 }]);

    const rules: UserNormalizationRule[] = [
      {
        id: "r1",
        scope: "artist",
        matchType: "exact",
        pattern: "Artist Alias",
        replacement: "Canonical Artist",
        enabled: true,
      },
    ];
    const remapped = await recomputeCanonicalKeys(db, rules);
    expect(remapped).toBeGreaterThanOrEqual(1);

    const plays = await db.plays.where("profileId").equals(profileId).toArray();
    const dict = await db.tracks.toArray();
    const loved = await db.lovedTracks.where("profileId").equals(profileId).toArray();
    expect(loved[0]?.canonArtistKey).toBe("canonical artist");

    const idx = ColumnarIndex.fromRows(plays, dict, loved);
    const lovedRes = idx.queryRawPlays(
      {
        viewMode: "canonical",
        excludeDuplicates: true,
        includeUntimestamped: false,
        timezone: "Europe/Warsaw",
        lovedOnly: true,
      },
      0,
      50,
    );
    expect(lovedRes.total).toBe(1);
    expect(lovedRes.items[0]?.canonArtistKey).toBe("canonical artist");
  });

  it("assigns Jan 1 00:30 CET consistently to year 2025 across Bento, Timeline, and available years", () => {
    // 2024-12-31 23:30:00 UTC == 2025-01-01 00:30:00 Europe/Warsaw
    const boundaryUts = Math.floor(Date.UTC(2024, 11, 31, 23, 30, 0) / 1000);
    const idx = ColumnarIndex.fromRows(
      [{ id: 1, profileId, uts: boundaryUts, trackId: 1, sourceId: SOURCE_ID.lastfm, flags: 0 }],
      [
        {
          id: 1,
          rawKey: "A\0AL\0T",
          artist: "A",
          album: "AL",
          track: "T",
          displayArtist: "A",
          displayAlbum: "AL",
          displayTrack: "T",
          canonArtistKey: "a",
          canonAlbumKey: "al",
          canonTrackKey: "t",
        },
      ],
      [],
    );

    expect(idx.getAvailableYears("Europe/Warsaw")).toEqual([2025]);
    const tl = idx.getTimelineSeries("year", {
      viewMode: "canonical",
      excludeDuplicates: true,
      includeUntimestamped: false,
      timezone: "Europe/Warsaw",
    });
    expect(tl.map((b) => b.label)).toEqual(["2025"]);

    const bento2025 = idx.getBentoPeriodReport(
      "year",
      {
        viewMode: "canonical",
        excludeDuplicates: true,
        includeUntimestamped: false,
        timezone: "Europe/Warsaw",
      },
      2025,
    );
    expect(bento2025.totalPlays).toBe(1);
  });

  it("computes maxConsecutiveDays accurately even when >100 entities exist", () => {
    const dict = Array.from({ length: 130 }, (_, i) => ({
      id: i + 1,
      rawKey: `Artist ${i}\0AL\0T`,
      artist: `Artist ${i}`,
      album: "AL",
      track: "T",
      displayArtist: `Artist ${i}`,
      displayAlbum: "AL",
      displayTrack: "T",
      canonArtistKey: `artist ${i}`,
      canonAlbumKey: "al",
      canonTrackKey: "t",
    }));

    const plays = [];
    // First 129 artists have 5 plays on day 0..4, except artist index 125 has 10 plays and 6 consecutive days
    let id = 1;
    for (let i = 0; i < 130; i++) {
      const count = i === 125 ? 6 : 2;
      for (let d = 0; d < count; d++) {
        plays.push({
          id: id++,
          profileId,
          uts: 1700000000 + d * 86400 + i,
          trackId: i + 1,
          sourceId: SOURCE_ID.lastfm,
          flags: 0,
        });
      }
    }

    const idx = ColumnarIndex.fromRows(plays, dict, []);
    const ranked = idx.getRankedEntities(
      "artist",
      "scrobbles",
      {
        viewMode: "canonical",
        excludeDuplicates: false,
        includeUntimestamped: false,
        timezone: "UTC",
      },
      5,
      0,
    );
    expect(ranked.items[0]?.name).toBe("Artist 125");
    expect(ranked.items[0]?.maxConsecutiveDays).toBe(6);
  });

  it("runs OLAP aggregations on 100,000 synthetic plays under 250ms", () => {
    const N = 100_000;
    const dict = Array.from({ length: 5000 }, (_, i) => ({
      id: i + 1,
      rawKey: `A${i % 400}\0AL${i % 800}\0T${i}`,
      artist: `Artist ${i % 400}`,
      album: `Album ${i % 800}`,
      track: `Track ${i}`,
      displayArtist: `Artist ${i % 400}`,
      displayAlbum: `Album ${i % 800}`,
      displayTrack: `Track ${i}`,
      canonArtistKey: `artist ${i % 400}`,
      canonAlbumKey: `album ${i % 800}`,
      canonTrackKey: `track ${i}`,
    }));
    const plays = Array.from({ length: N }, (_, i) => ({
      id: i + 1,
      profileId,
      uts: 1650000000 + i * 300,
      trackId: (i % 5000) + 1,
      sourceId: SOURCE_ID.lastfm,
      flags: 0,
    }));

    const idx = ColumnarIndex.fromRows(plays, dict, []);
    const t0 = performance.now();
    const overview = idx.getOverviewStats({
      viewMode: "canonical",
      excludeDuplicates: true,
      includeUntimestamped: false,
      timezone: "Europe/Warsaw",
    });
    const bento = idx.getBentoPeriodReport("all", {
      viewMode: "canonical",
      excludeDuplicates: true,
      includeUntimestamped: false,
      timezone: "Europe/Warsaw",
    });
    const dt = performance.now() - t0;

    expect(overview.totalPlays).toBe(N);
    expect(bento.artists.top).toHaveLength(5);
    expect(dt).toBeLessThan(250);
  });

  it("handles IANA DST timezone boundaries accurately", () => {
    // 2024-03-31 00:30:00 UTC -> Europe/Warsaw is UTC+1 (01:30)
    const beforeDst = getLocalDateParts(Date.UTC(2024, 2, 31, 0, 30, 0) / 1000, "Europe/Warsaw");
    // 2024-03-31 01:30:00 UTC -> Europe/Warsaw jumped to UTC+2 (03:30)
    const afterDst = getLocalDateParts(Date.UTC(2024, 2, 31, 1, 30, 0) / 1000, "Europe/Warsaw");
    expect(beforeDst.hour).toBe(1);
    expect(afterDst.hour).toBe(3);
  });
});
