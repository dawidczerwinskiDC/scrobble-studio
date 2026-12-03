import type { InstantPreviewData } from "@/core/domain/ledger";
import type { IngestedScrobbleItem } from "./lastfm-client";

const LB_API = "https://api.listenbrainz.org/1";

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    }, { once: true });
  });
}

export async function fetchListenBrainzPreview(
  username: string,
  fetchImpl: typeof fetch = fetch,
): Promise<InstantPreviewData> {
  const enc = encodeURIComponent(username);
  const [countRes, listensRes] = await Promise.all([
    fetchImpl(`${LB_API}/user/${enc}/listen-count`),
    fetchImpl(`${LB_API}/user/${enc}/listens?count=20`),
  ]);

  if (!countRes.ok) {
    throw new Error(`ListenBrainz user "${username}" not found (HTTP ${countRes.status})`);
  }

  const countJson = (await countRes.json()) as { payload?: { count?: number } };
  const listensJson = (await listensRes.json()) as {
    payload?: { listens?: Array<Record<string, unknown>> };
  };

  const recentSample = (listensJson.payload?.listens ?? []).map((l) => {
    const meta = (l.track_metadata ?? {}) as Record<string, unknown>;
    return {
      artist: String(meta.artist_name ?? ""),
      album: String(meta.release_name ?? ""),
      track: String(meta.track_name ?? ""),
      uts: Number(l.listened_at ?? 0),
    };
  });

  return {
    provider: "listenbrainz",
    username,
    displayName: username,
    totalReported: Number(countJson.payload?.count ?? 0),
    topArtists: [],
    topAlbums: [],
    topTracks: [],
    recentSample,
  };
}

export async function syncListenBrainzListens(opts: {
  username: string;
  minTs?: number;
  maxTs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  onBatch: (fetched: number, estimatedTotal: number, items: IngestedScrobbleItem[]) => Promise<void>;
}): Promise<{ totalFetched: number }> {
  const fetchFn = opts.fetchImpl ?? fetch;
  const enc = encodeURIComponent(opts.username);

  const countRes = await fetchFn(`${LB_API}/user/${enc}/listen-count`, { signal: opts.signal });
  if (!countRes.ok) throw new Error(`ListenBrainz HTTP ${countRes.status}`);
  const countJson = (await countRes.json()) as { payload?: { count?: number } };
  const estimatedTotal = Number(countJson.payload?.count ?? 0);

  let cursorMaxTs = opts.maxTs;
  let totalFetched = 0;

  while (true) {
    if (opts.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const qs = new URLSearchParams({ count: "100" });
    if (cursorMaxTs !== undefined) qs.set("max_ts", String(cursorMaxTs));
    if (opts.minTs !== undefined) qs.set("min_ts", String(opts.minTs));

    const res = await fetchFn(`${LB_API}/user/${enc}/listens?${qs.toString()}`, { signal: opts.signal });
    if (res.status === 429) {
      const resetIn = Number(res.headers.get("X-RateLimit-Reset-In") ?? 2);
      await sleep(Math.max(1000, resetIn * 1000), opts.signal);
      continue;
    }
    if (!res.ok) throw new Error(`ListenBrainz HTTP ${res.status}`);

    const data = (await res.json()) as {
      payload?: { listens?: Array<Record<string, unknown>> };
    };
    const listens = data.payload?.listens ?? [];
    if (listens.length === 0) break;

    const items: IngestedScrobbleItem[] = [];
    let minSeenTs = Number.MAX_SAFE_INTEGER;

    for (const l of listens) {
      const uts = Number(l.listened_at ?? 0);
      if (uts > 0 && uts < minSeenTs) minSeenTs = uts;
      const meta = (l.track_metadata ?? {}) as Record<string, unknown>;
      const info = (meta.additional_info ?? {}) as Record<string, unknown>;
      const mbidMap = (meta.mbid_mapping ?? {}) as Record<string, unknown>;
      const artist = String(meta.artist_name ?? "").trim();
      const track = String(meta.track_name ?? "").trim();
      const album = String(meta.release_name ?? "").trim();
      if (!artist || !track) continue;

      const artistMbids = (info.artist_mbids ?? mbidMap.artist_mbids) as string[] | undefined;
      items.push({
        uts: uts > 0 ? Math.floor(uts) : 0,
        artist,
        album,
        track,
        artistMbid: artistMbids?.[0],
        albumMbid: typeof (info.release_mbid ?? mbidMap.release_mbid) === "string" ? String(info.release_mbid ?? mbidMap.release_mbid) : undefined,
        trackMbid: typeof (info.recording_mbid ?? mbidMap.recording_mbid) === "string" ? String(info.recording_mbid ?? mbidMap.recording_mbid) : undefined,
        msPlayed: typeof info.duration_ms === "number" ? info.duration_ms : undefined,
        isUntimestamped: uts <= 0,
      });
    }

    totalFetched += items.length;
    await opts.onBatch(totalFetched, Math.max(estimatedTotal, totalFetched), items);

    if (listens.length < 100 || !Number.isFinite(minSeenTs)) break;
    if (opts.minTs !== undefined && minSeenTs <= opts.minTs) break;
    cursorMaxTs = minSeenTs;

    const remaining = Number(res.headers.get("X-RateLimit-Remaining") ?? 10);
    if (remaining <= 2) {
      const resetIn = Number(res.headers.get("X-RateLimit-Reset-In") ?? 1);
      await sleep(Math.max(500, resetIn * 1000), opts.signal);
    } else {
      await sleep(120, opts.signal);
    }
  }

  return { totalFetched };
}
