import { describe, expect, it, vi } from "vitest";
import {
  LastFmApiError,
  stripStarPlaceholder,
  syncRecentTracks,
} from "@/core/ingestion/lastfm-client";

describe("ingestion/lastfm-client", () => {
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
