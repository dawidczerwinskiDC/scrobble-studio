import { describe, expect, it, vi } from "vitest";
import {
  asArray,
  fetchLovedTracks,
  LastFmApiError,
  stripStarPlaceholder,
  syncRecentTracks,
} from "@/core/ingestion/lastfm-client";

describe("ingestion/lastfm-client", () => {
  it("normalizes single-object XML-to-JSON collections cleanly via asArray", () => {
    expect(asArray(null)).toEqual([]);
    expect(asArray(undefined)).toEqual([]);
    expect(asArray({ name: "Single" })).toEqual([{ name: "Single" }]);
    expect(asArray([{ name: "A" }, { name: "B" }])).toEqual([{ name: "A" }, { name: "B" }]);
  });

  it("strips the deprecated Last.fm star placeholder image hash", () => {
    expect(
      stripStarPlaceholder(
        "https://lastfm.freetls.fastly.net/i/u/300x300/2a96cbd8b46e442fc41c2b86b821562f.png",
      ),
    ).toBeUndefined();
    expect(
      stripStarPlaceholder("https://lastfm.freetls.fastly.net/i/u/300x300/abcdef123456.jpg"),
    ).toBe("https://lastfm.freetls.fastly.net/i/u/300x300/abcdef123456.jpg");
  });

  it("aborts immediately on Error 26 (Suspended API Key) and 401/403/503 with 0 retries", async () => {
    for (const scenario of [
      { status: 403, body: { error: 26, message: "Suspended API key" }, expectedCode: 26 },
      { status: 401, body: { error: 401, message: "Valid access PIN required." }, expectedCode: 401 },
      { status: 403, body: { error: 403, message: "Proxy locked" }, expectedCode: 403 },
      { status: 503, body: { error: 503, message: "Proxy disabled" }, expectedCode: 503 },
    ]) {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: false,
        status: scenario.status,
        json: async () => scenario.body,
      });

      await expect(
        syncRecentTracks({
          username: "rj",
          toUts: 1800000000,
          fetchImpl: fetchMock as unknown as typeof fetch,
          onBatch: async () => {},
        }),
      ).rejects.toMatchObject({ code: scenario.expectedCode });

      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it("handles 1-element object payloads in user.getrecenttracks and user.getlovedtracks without TypeError", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes("user.getlovedtracks")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            lovedtracks: {
              "@attr": { page: "1", totalPages: "1" },
              track: {
                name: "Single Loved Track",
                artist: { name: "Single Artist" },
                date: { uts: "1700000000" },
              },
            },
          }),
        };
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          recenttracks: {
            "@attr": { page: "1", totalPages: "1", total: "1" },
            track: {
              name: "Single Recent Track",
              artist: { "#text": "Single Artist" },
              album: { "#text": "Single Album" },
              date: { uts: "1700000100" },
              image: { size: "extralarge", "#text": "https://example.com/cover.jpg" },
            },
          },
        }),
      };
    });

    const loved = await fetchLovedTracks("rj", { fetchImpl: fetchMock as unknown as typeof fetch });
    expect(loved).toEqual([{ artist: "Single Artist", track: "Single Loved Track", lovedUts: 1700000000 }]);

    const batches: number[] = [];
    const res = await syncRecentTracks({
      username: "rj",
      toUts: 1800000000,
      fetchImpl: fetchMock as unknown as typeof fetch,
      onBatch: async (_p, _tp, items) => {
        batches.push(items.length);
      },
    });
    expect(res.totalFetched).toBe(1);
    expect(batches).toEqual([1]);
  });

  it("maintains a contiguous sliding watermark when concurrent pages finish out of order", async () => {
    // Page 1 returns totalPages=5; page 4 resolves immediately while pages 2 & 3 delay longer
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      const page = Number(new URL(url, "http://localhost").searchParams.get("page") ?? "1");
      if (page === 2 || page === 3) {
        await new Promise((r) => setTimeout(r, 40));
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          recenttracks: {
            "@attr": { page: String(page), totalPages: "5", total: "5" },
            track: [
              {
                name: `Track ${page}`,
                artist: { "#text": "Artist", mbid: "" },
                album: { "#text": "Album", mbid: "" },
                date: { uts: String(1700000000 + page * 100) },
                image: [],
              },
            ],
          },
        }),
      };
    });

    const commits: Array<{ page: number; watermark: number }> = [];
    await syncRecentTracks({
      username: "rj",
      toUts: 1800000000,
      concurrency: 3,
      baseDelayMs: 1,
      fetchImpl: fetchMock as unknown as typeof fetch,
      onBatch: async (page, _tp, _items, watermark) => {
        commits.push({ page, watermark });
      },
    });

    // Watermark must NEVER jump past an unfinished lower page and must never decrease
    for (let i = 1; i < commits.length; i++) {
      expect(commits[i]!.watermark).toBeGreaterThanOrEqual(commits[i - 1]!.watermark);
    }
    const page4Commit = commits.find((c) => c.page === 4);
    if (page4Commit && commits.findIndex((c) => c.page === 4) < commits.findIndex((c) => c.page === 2)) {
      expect(page4Commit.watermark).toBe(1);
    }
    expect(commits[commits.length - 1]!.watermark).toBe(5);
  });

  it("targets /api/lastfm with zero api_key param, sends x-studio-pin only when provided, retries Error 29, and strips nowplaying + uts=0", async () => {
    let calls = 0;
    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      calls++;
      expect(url.startsWith("/api/lastfm?")).toBe(true);
      expect(url).not.toContain("api_key");
      expect(url).toContain("to=1800000000");
      expect(url).toContain("limit=200");
      expect((init?.headers as Record<string, string>)?.["x-studio-pin"]).toBe("secret-pin");

      if (calls === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ error: 29, message: "Rate limit exceeded" }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          recenttracks: {
            "@attr": { page: "1", totalPages: "1", total: "2" },
            track: [
              {
                "@attr": { nowplaying: "true" },
                name: "Live Track",
                artist: { "#text": "Artist A", mbid: "" },
                album: { "#text": "Album A", mbid: "" },
                image: [],
              },
              {
                name: "My Sweet Lord (2014 Remaster)",
                mbid: "t-mbid",
                artist: { "#text": "George Harrison", mbid: "a-mbid" },
                album: { "#text": "All Things Must Pass", mbid: "al-mbid" },
                date: { uts: "1700000100", "#text": "14 Nov 2023, 22:15" },
                image: [
                  {
                    size: "extralarge",
                    "#text": "https://lastfm.freetls.fastly.net/i/u/300x300/real.jpg",
                  },
                ],
              },
              {
                name: "Bootstrap Track",
                artist: { "#text": "Old Artist", mbid: "" },
                album: { "#text": "Old Album", mbid: "" },
                image: [],
              },
            ],
          },
        }),
      };
    });

    const batches: Array<{ page: number; count: number; utsList: number[] }> = [];
    const res = await syncRecentTracks({
      username: "rj",
      accessPin: "secret-pin",
      toUts: 1800000000,
      baseDelayMs: 1,
      fetchImpl: fetchMock as unknown as typeof fetch,
      onBatch: async (page, _totalPages, items) => {
        batches.push({ page, count: items.length, utsList: items.map((i) => i.uts) });
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res.nowPlaying?.track).toBe("Live Track");
    expect(batches).toHaveLength(1);
    expect(batches[0]?.utsList).toEqual([1700000100, 0]);
  });

  it("omits x-studio-pin header when accessPin is not set and surfaces Error 17", async () => {
    const fetchMock = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      expect(init?.headers).toBeUndefined();
      return {
        ok: false,
        status: 403,
        json: async () => ({ error: 17, message: "Login: User required to be logged in" }),
      };
    });

    try {
      await syncRecentTracks({
        username: "PrivateUser",
        toUts: 1800000000,
        fetchImpl: fetchMock as unknown as typeof fetch,
        onBatch: async () => {},
      });
      expect.unreachable("Expected LastFmApiError");
    } catch (err) {
      expect(err).toBeInstanceOf(LastFmApiError);
      expect((err as LastFmApiError).code).toBe(17);
    }
  });
});
