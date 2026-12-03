import { describe, expect, it, vi } from "vitest";
import {
  fetchListenBrainzPreview,
  syncListenBrainzListens,
} from "@/core/ingestion/listenbrainz-client";

describe("ingestion/listenbrainz-client", () => {
  it("fetches ListenBrainz preview and throws clean error on missing user", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes("/user/missing_user/")) {
        return new Response("Not Found", { status: 404 });
      }
      if (url.includes("/listen-count")) {
        return new Response(JSON.stringify({ payload: { count: 42 } }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          payload: {
            listens: [
              {
                listened_at: 1700000100,
                track_metadata: {
                  artist_name: "George Harrison",
                  release_name: "All Things Must Pass",
                  track_name: "My Sweet Lord",
                },
              },
            ],
          },
        }),
        { status: 200 },
      );
    });

    const preview = await fetchListenBrainzPreview(
      "demo_listener",
      fetchMock as unknown as typeof fetch,
    );
    expect(preview.provider).toBe("listenbrainz");
    expect(preview.totalReported).toBe(42);
    expect(preview.recentSample[0]?.track).toBe("My Sweet Lord");

    await expect(
      fetchListenBrainzPreview("missing_user", fetchMock as unknown as typeof fetch),
    ).rejects.toThrow(/not found/i);
  });

  it("paginates listens via max_ts and retries HTTP 429 cleanly", async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => ({
      listened_at: 1700010000 - i * 10,
      track_metadata: {
        artist_name: "Artist",
        track_name: `Track ${i}`,
        release_name: "Album",
        additional_info: { recording_mbid: `mbid-${i}`, duration_ms: 180000 },
      },
    }));
    const page2 = [
      {
        listened_at: 1700000100,
        track_metadata: {
          artist_name: "Artist",
          track_name: "Oldest Track",
          release_name: "Album",
        },
      },
    ];

    let listCallCount = 0;
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes("/listen-count")) {
        return new Response(JSON.stringify({ payload: { count: 101 } }), { status: 200 });
      }
      listCallCount++;
      if (listCallCount === 1) {
        return new Response("Too Many Requests", {
          status: 429,
          headers: { "X-RateLimit-Reset-In": "0" },
        });
      }
      if (url.includes("max_ts=")) {
        return new Response(JSON.stringify({ payload: { listens: page2 } }), { status: 200 });
      }
      return new Response(JSON.stringify({ payload: { listens: page1 } }), {
        status: 200,
        headers: { "X-RateLimit-Remaining": "5" },
      });
    });

    const seenBatches: number[] = [];
    const res = await syncListenBrainzListens({
      username: "demo_listener",
      fetchImpl: fetchMock as unknown as typeof fetch,
      onBatch: async (_fetched, _est, items) => {
        seenBatches.push(items.length);
      },
    });

    expect(res.totalFetched).toBe(101);
    expect(seenBatches).toEqual([100, 1]);
  });
});
