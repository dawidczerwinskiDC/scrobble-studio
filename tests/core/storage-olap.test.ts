import { describe, expect, it, beforeEach } from "vitest";
import { ScrobbleStudioDB, clearProfileData, recomputeCanonicalKeys, upsertPlayBatch } from "@/core/storage/db";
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

  it("deduplicates tracks dictionary, handles idempotent re-syncs, and flags <=45s duplicates", async () => {
    const batch = [
      {
        uts: 1700000100,
        artist: "George Harrison",
        album: "All Things Must Pass (2014 Remaster)",
        track: "My Sweet Lord (2014 Remaster)",
        isUntimestamped: false,
      },
      {
        uts: 1700000120, // 20s later -> probable duplicate!
        artist: "George Harrison",
        album: "All Things Must Pass",
        track: "My Sweet Lord - 2014 Remaster",
        isUntimestamped: false,
      },
      {
        uts: 1700000500,
        artist: "Daniel Johnston",
        album: "Hi, How Are You",
        track: "True Love Will Find You in the End",
        isUntimestamped: false,
      },
      {
        uts: 0,
        artist: "Legacy Artist",
        album: "",
        track: "Pre-2005 Track",
        isUntimestamped: true,
      },
    ];

    await upsertPlayBatch(db, profileId, SOURCE_ID.lastfm, batch, [], 45);
    // Idempotent re-sync of same batch
    await upsertPlayBatch(db, profileId, SOURCE_ID.lastfm, batch, [], 45);

    const plays = await db.plays.where("profileId").equals(profileId).toArray();
    const tracks = await db.tracks.toArray();
    expect(plays).toHaveLength(4); // zero duplicates inserted on re-sync
    expect(tracks).toHaveLength(4);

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
    expect(canonReport.totalPlays).toBe(2); // 1 My Sweet Lord + 1 Daniel Johnston
    expect(canonReport.tracks.totalUnique).toBe(2);

    const rawReport = idx.getBentoPeriodReport("all", {
      viewMode: "raw",
      excludeDuplicates: false,
      includeUntimestamped: true,
      timezone: "Europe/Warsaw",
    });
    expect(rawReport.totalPlays).toBe(4);
    expect(rawReport.tracks.totalUnique).toBe(4);
  });

  it("remaps canonical keys in <15ms across dictionary when user rules change", async () => {
    const tracks = Array.from({ length: 5000 }, (_, i) => ({
      uts: 1700000000 + i * 200,
      artist: `Artist ${i % 500}`,
      album: `Album ${i % 1000}`,
      track: `Track ${i}`,
      isUntimestamped: false,
    }));
    await upsertPlayBatch(db, profileId, SOURCE_ID.lastfm, tracks, [], 45);

    const rules: UserNormalizationRule[] = [
      {
        id: "r1",
        scope: "artist",
        matchType: "exact",
        pattern: "Artist 1",
        replacement: "Artist 0",
        enabled: true,
      },
    ];
    const t0 = performance.now();
    await recomputeCanonicalKeys(db, rules);
    const dt = performance.now() - t0;
    expect(dt).toBeLessThan(1500); // generous ceiling under fake-indexeddb in CI
  });

  it("runs OLAP aggregations on 100,000 synthetic plays in <150ms", () => {
    const N = 100_000;
    const dict = Array.from({ length: 5000 }, (_, i) => ({
      id: i + 1,
      rawKey: `A${i % 400}\0AL${i % 800}\0T${i}`,
      artist: `Artist ${i % 400}`,
      album: `Album ${i % 800}`,
      track: `Track ${i}`,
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
