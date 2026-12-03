import type { InstantPreviewData, NowPlayingTrack } from "@/core/domain/ledger";

const DEFAULT_PROXY_ENDPOINT = "/api/lastfm";
const STAR_PLACEHOLDER_HASH = "2a96cbd8b46e442fc41c2b86b821562f";

export class LastFmApiError extends Error {
  constructor(
    public readonly code: number,
    message: string,
    public readonly retryable: boolean,
  ) {
    super(message);
    this.name = "LastFmApiError";
  }
}

export interface IngestedScrobbleItem {
  uts: number;
  artist: string;
  album: string;
  track: string;
  artistMbid?: string;
  albumMbid?: string;
  trackMbid?: string;
  albumArtUrl?: string;
  msPlayed?: number;
  isUntimestamped: boolean;
}

export interface IngestedLovedItem {
  artist: string;
  track: string;
  lovedUts: number;
}

export interface LastFmRequestOptions {
  accessPin?: string;
  endpoint?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

/**
 * Last.fm's XML-to-JSON bridge returns a single object instead of an array
 * whenever a collection contains exactly 1 item.
 */
export function asArray<T>(val: T | T[] | null | undefined): T[] {
  if (val === null || val === undefined) return [];
  return Array.isArray(val) ? val : [val];
}

export function stripStarPlaceholder(url?: string): string | undefined {
  if (!url) return undefined;
  const trimmed = url.trim();
  if (!trimmed || trimmed.includes(STAR_PLACEHOLDER_HASH)) return undefined;
  return trimmed;
}

function resolveEndpoint(endpoint: string): string {
  if (/^https?:\/\//i.test(endpoint)) return endpoint;
  if (
    typeof self !== "undefined" &&
    self.location?.origin &&
    self.location.origin !== "null" &&
    /^https?:$/i.test(self.location.protocol)
  ) {
    return `${self.location.origin}${endpoint.startsWith("/") ? endpoint : `/${endpoint}`}`;
  }
  return endpoint;
}

function pickLargestImage(
  images?: Array<{ size?: string; "#text"?: string }> | { size?: string; "#text"?: string },
): string | undefined {
  const list = asArray(images);
  if (list.length === 0) return undefined;
  for (const preferred of ["extralarge", "mega", "large", "medium", "small"]) {
    const hit = list.find((img) => img.size === preferred && img["#text"]);
    const cleaned = stripStarPlaceholder(hit?.["#text"]);
    if (cleaned) return cleaned;
  }
  for (let i = list.length - 1; i >= 0; i--) {
    const cleaned = stripStarPlaceholder(list[i]?.["#text"]);
    if (cleaned) return cleaned;
  }
  return undefined;
}

function isRetryableCode(code: number, httpStatus: number): boolean {
  if (
    httpStatus === 400 ||
    httpStatus === 401 ||
    httpStatus === 403 ||
    httpStatus === 404 ||
    httpStatus === 503
  ) {
    return false;
  }
  if (
    code === 26 ||
    code === 10 ||
    code === 6 ||
    code === 17 ||
    code === 401 ||
    code === 403 ||
    code === 503
  ) {
    return false;
  }
  if (code === 29 || code === 8 || code === 11 || code === 16) return true;
  return httpStatus === 429 || (httpStatus >= 500 && httpStatus !== 503);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function callLastFm<T>(
  params: Record<string, string | number | undefined>,
  options: {
    accessPin?: string;
    endpoint?: string;
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
    maxRetries?: number;
    baseDelayMs?: number;
  } = {},
): Promise<T> {
  const fetchFn = options.fetchImpl ?? fetch;
  const maxRetries = options.maxRetries ?? 5;
  const baseDelayMs = options.baseDelayMs ?? 350;
  const baseEndpoint = resolveEndpoint(options.endpoint ?? DEFAULT_PROXY_ENDPOINT);

  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (k === "api_key" || k === "sk") continue;
    if (v !== undefined && v !== "") qs.set(k, String(v));
  }
  const url = `${baseEndpoint}?${qs.toString()}`;
  const trimmedPin = options.accessPin?.trim();
  const headers = trimmedPin ? { "x-studio-pin": trimmedPin } : undefined;

  let attempt = 0;
  while (true) {
    const res = await fetchFn(url, {
      method: "GET",
      signal: options.signal,
      ...(headers ? { headers } : {}),
    });
    let json: Record<string, unknown>;
    try {
      json = (await res.json()) as Record<string, unknown>;
    } catch {
      const canRetryHttp = res.status === 429 || (res.status >= 500 && res.status !== 503);
      if (attempt < maxRetries && canRetryHttp) {
        attempt++;
        await sleep(baseDelayMs * 2 ** attempt, options.signal);
        continue;
      }
      throw new LastFmApiError(res.status || 0, `HTTP ${res.status} invalid JSON`, false);
    }

    if (typeof json.error === "number") {
      const code = json.error;
      const msg = typeof json.message === "string" ? json.message : `Last.fm error ${code}`;
      const retryable = isRetryableCode(code, res.status);
      if (!retryable || attempt >= maxRetries) {
        throw new LastFmApiError(code, msg, retryable);
      }
      attempt++;
      const jitter = Math.floor(Math.random() * 120);
      await sleep(baseDelayMs * 2 ** attempt + jitter, options.signal);
      continue;
    }

    if (!res.ok) {
      const canRetryHttp = res.status === 429 || (res.status >= 500 && res.status !== 503);
      if (attempt < maxRetries && canRetryHttp) {
        attempt++;
        await sleep(baseDelayMs * 2 ** attempt, options.signal);
        continue;
      }
      const errMsg = typeof json.message === "string" ? json.message : `HTTP ${res.status}`;
      throw new LastFmApiError(res.status, errMsg, false);
    }

    return json as T;
  }
}

export async function fetchInstantPreview(
  username: string,
  options: LastFmRequestOptions = {},
): Promise<InstantPreviewData> {
  const callOpts = {
    accessPin: options.accessPin,
    endpoint: options.endpoint,
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  };
  const [infoRes, artistsRes, albumsRes, tracksRes, recentRes] = await Promise.all([
    callLastFm<{ user: Record<string, unknown> }>(
      { method: "user.getinfo", user: username },
      callOpts,
    ),
    callLastFm<{ topartists?: { artist?: Array<Record<string, unknown>> | Record<string, unknown> } }>(
      { method: "user.gettopartists", user: username, period: "overall", limit: 10 },
      callOpts,
    ),
    callLastFm<{ topalbums?: { album?: Array<Record<string, unknown>> | Record<string, unknown> } }>(
      { method: "user.gettopalbums", user: username, period: "overall", limit: 10 },
      callOpts,
    ),
    callLastFm<{ toptracks?: { track?: Array<Record<string, unknown>> | Record<string, unknown> } }>(
      { method: "user.gettoptracks", user: username, period: "overall", limit: 10 },
      callOpts,
    ),
    callLastFm<{ recenttracks?: { track?: Array<Record<string, unknown>> | Record<string, unknown> } }>(
      { method: "user.getrecenttracks", user: username, limit: 10 },
      callOpts,
    ),
  ]);

  const u = infoRes.user;
  const reg = u.registered as { unixtime?: string } | undefined;
  const topArtists = asArray(artistsRes.topartists?.artist).map((a) => ({
    name: String(a.name ?? ""),
    playcount: Number(a.playcount ?? 0),
    artUrl: pickLargestImage(a.image as Array<{ size?: string; "#text"?: string }>),
  }));
  const topAlbums = asArray(albumsRes.topalbums?.album).map((al) => ({
    name: String(al.name ?? ""),
    artist: String((al.artist as { name?: string })?.name ?? ""),
    playcount: Number(al.playcount ?? 0),
    artUrl: pickLargestImage(al.image as Array<{ size?: string; "#text"?: string }>),
  }));
  const topTracks = asArray(tracksRes.toptracks?.track).map((t) => ({
    name: String(t.name ?? ""),
    artist: String((t.artist as { name?: string })?.name ?? ""),
    playcount: Number(t.playcount ?? 0),
    artUrl: pickLargestImage(t.image as Array<{ size?: string; "#text"?: string }>),
  }));

  let nowPlaying: NowPlayingTrack | undefined;
  const recentSample: InstantPreviewData["recentSample"] = [];
  for (const raw of asArray(recentRes.recenttracks?.track)) {
    const attr = raw["@attr"] as { nowplaying?: string } | undefined;
    const artist = String((raw.artist as { "#text"?: string })?.["#text"] ?? "");
    const album = String((raw.album as { "#text"?: string })?.["#text"] ?? "");
    const track = String(raw.name ?? "");
    const artUrl = pickLargestImage(raw.image as Array<{ size?: string; "#text"?: string }>);
    if (attr?.nowplaying === "true") {
      nowPlaying = { artist, album, track, artUrl, url: typeof raw.url === "string" ? raw.url : undefined };
    } else {
      const uts = Number((raw.date as { uts?: string })?.uts ?? 0);
      recentSample.push({ artist, album, track, uts, artUrl });
    }
  }

  return {
    provider: "lastfm",
    username: String(u.name ?? username),
    displayName: typeof u.realname === "string" && u.realname ? u.realname : String(u.name ?? username),
    avatarUrl: pickLargestImage(u.image as Array<{ size?: string; "#text"?: string }>),
    isPro: String(u.subscriber ?? "0") === "1",
    registeredUts: reg?.unixtime ? Number(reg.unixtime) : undefined,
    totalReported: Number(u.playcount ?? 0),
    nowPlaying,
    topArtists,
    topAlbums,
    topTracks,
    recentSample,
  };
}

export async function fetchLovedTracks(
  username: string,
  options: LastFmRequestOptions & { onProgress?: (p: number, tp: number) => void } = {},
): Promise<IngestedLovedItem[]> {
  const all: IngestedLovedItem[] = [];
  let page = 1;
  let totalPages = 1;

  while (page <= totalPages) {
    const res = await callLastFm<{
      lovedtracks?: {
        "@attr"?: { totalPages?: string };
        track?: Array<Record<string, unknown>> | Record<string, unknown>;
      };
    }>(
      {
        method: "user.getlovedtracks",
        user: username,
        limit: 200,
        page,
      },
      {
        accessPin: options.accessPin,
        endpoint: options.endpoint,
        fetchImpl: options.fetchImpl,
        signal: options.signal,
      },
    );

    totalPages = Math.max(1, Number(res.lovedtracks?.["@attr"]?.totalPages ?? 1));
    const tracks = asArray(res.lovedtracks?.track);
    for (const t of tracks) {
      const artist = String((t.artist as { name?: string })?.name ?? "");
      const track = String(t.name ?? "");
      const lovedUts = Number((t.date as { uts?: string })?.uts ?? 0);
      if (artist && track) all.push({ artist, track, lovedUts });
    }
    options.onProgress?.(page, totalPages);
    page++;
    if (page <= totalPages) await sleep(280, options.signal);
  }
  return all;
}

export interface SyncRecentTracksOptions {
  username: string;
  accessPin?: string;
  endpoint?: string;
  fromUts?: number;
  toUts: number;
  startPage?: number;
  concurrency?: number;
  baseDelayMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  onBatch: (
    page: number,
    totalPages: number,
    items: IngestedScrobbleItem[],
    contiguousWatermark: number,
  ) => Promise<void>;
}

export async function syncRecentTracks(opts: SyncRecentTracksOptions): Promise<{
  totalPages: number;
  totalFetched: number;
  nowPlaying?: NowPlayingTrack;
}> {
  const fetchPage = async (page: number) => {
    const res = await callLastFm<{
      recenttracks?: {
        "@attr"?: { totalPages?: string; total?: string };
        track?: Array<Record<string, unknown>> | Record<string, unknown>;
      };
    }>(
      {
        method: "user.getrecenttracks",
        user: opts.username,
        limit: 200,
        page,
        extended: 0,
        to: opts.toUts,
        ...(opts.fromUts && opts.fromUts > 0 ? { from: opts.fromUts } : {}),
      },
      {
        accessPin: opts.accessPin,
        endpoint: opts.endpoint,
        fetchImpl: opts.fetchImpl,
        signal: opts.signal,
        baseDelayMs: opts.baseDelayMs,
      },
    );

    const totalPages = Math.max(0, Number(res.recenttracks?.["@attr"]?.totalPages ?? 0));
    const rawTracks = asArray(res.recenttracks?.track);
    let nowPlaying: NowPlayingTrack | undefined;
    const items: IngestedScrobbleItem[] = [];

    for (const raw of rawTracks) {
      const attr = raw["@attr"] as { nowplaying?: string } | undefined;
      const artist = String((raw.artist as { "#text"?: string })?.["#text"] ?? "").trim();
      const album = String((raw.album as { "#text"?: string })?.["#text"] ?? "").trim();
      const track = String(raw.name ?? "").trim();
      const artUrl = pickLargestImage(raw.image as Array<{ size?: string; "#text"?: string }>);

      if (attr?.nowplaying === "true") {
        nowPlaying = { artist, album, track, artUrl, url: typeof raw.url === "string" ? raw.url : undefined };
        continue;
      }

      if (!artist || !track) continue;
      const utsRaw = Number((raw.date as { uts?: string })?.uts ?? 0);
      const isUntimestamped = !Number.isFinite(utsRaw) || utsRaw <= 0;

      items.push({
        uts: isUntimestamped ? 0 : Math.floor(utsRaw),
        artist,
        album,
        track,
        artistMbid:
          typeof (raw.artist as { mbid?: string })?.mbid === "string" &&
          (raw.artist as { mbid?: string }).mbid
            ? (raw.artist as { mbid?: string }).mbid
            : undefined,
        albumMbid:
          typeof (raw.album as { mbid?: string })?.mbid === "string" &&
          (raw.album as { mbid?: string }).mbid
            ? (raw.album as { mbid?: string }).mbid
            : undefined,
        trackMbid: typeof raw.mbid === "string" && raw.mbid ? raw.mbid : undefined,
        albumArtUrl: artUrl,
        isUntimestamped,
      });
    }

    return { totalPages, items, nowPlaying };
  };

  const firstPageNum = Math.max(1, opts.startPage ?? 1);
  const completedPages = new Set<number>();
  let contiguousWatermark = firstPageNum - 1;
  let commitQueue: Promise<void> = Promise.resolve();

  const enqueueBatch = (page: number, tp: number, items: IngestedScrobbleItem[]): Promise<void> => {
    const nextCommit = commitQueue.then(async () => {
      completedPages.add(page);
      while (completedPages.has(contiguousWatermark + 1)) {
        contiguousWatermark++;
      }
      await opts.onBatch(page, tp, items, contiguousWatermark);
    });
    // Keep queue usable cleanly if caller catches error
    commitQueue = nextCommit.catch(() => {});
    return nextCommit;
  };

  const first = await fetchPage(firstPageNum);
  let totalFetched = first.items.length;
  if (first.totalPages === 0 && first.items.length === 0) {
    return { totalPages: 0, totalFetched: 0, nowPlaying: first.nowPlaying };
  }
  await enqueueBatch(firstPageNum, Math.max(1, first.totalPages), first.items);

  const totalPages = first.totalPages;
  const concurrency = Math.max(1, Math.min(3, opts.concurrency ?? 3));
  let nextPage = firstPageNum + 1;

  // Bounded worker pool keeping request rate safely around ~3-4 req/s while commits advance contiguous watermark
  const workers = Array.from(
    { length: Math.min(concurrency, Math.max(0, totalPages - firstPageNum)) },
    async () => {
      while (nextPage <= totalPages) {
        if (opts.signal?.aborted) throw new DOMException("Aborted", "AbortError");
        const pageToFetch = nextPage++;
        await sleep(260 * concurrency, opts.signal);
        const res = await fetchPage(pageToFetch);
        totalFetched += res.items.length;
        await enqueueBatch(pageToFetch, totalPages, res.items);
      }
    },
  );

  await Promise.all(workers);
  return { totalPages, totalFetched, nowPlaying: first.nowPlaying };
}
