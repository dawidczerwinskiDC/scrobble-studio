import { NextResponse } from "next/server";
import { z } from "zod";
import { assertProxyAuthorized } from "@/lib/lastfm-proxy-auth";

const ALLOWED_METHODS = [
  "user.getinfo",
  "user.getrecenttracks",
  "user.gettopartists",
  "user.gettopalbums",
  "user.gettoptracks",
  "user.getlovedtracks",
  "user.getfriends",
] as const;

const ProxyQuerySchema = z.object({
  method: z.enum(ALLOWED_METHODS),
  user: z.string().trim().min(1).max(64),
  page: z.coerce.number().int().min(1).max(100_000).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  from: z.coerce.number().int().min(0).optional(),
  to: z.coerce.number().int().min(0).optional(),
  period: z.enum(["overall", "7day", "1month", "3month", "6month", "12month"]).optional(),
  extended: z.enum(["0", "1"]).optional(),
});

const UPSTREAM_ENDPOINT = "https://ws.audioscrobbler.com/2.0/";
const USER_AGENT = "ScrobbleStudio/1.0 (private-local-analytics)";
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function handleLastFmProxyGet(
  req: Request,
  deps: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch } = {},
): Promise<NextResponse> {
  const auth = assertProxyAuthorized(req, deps.env ?? process.env);
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.errorCode, code: auth.code, message: auth.message },
      { status: auth.status, headers: NO_STORE_HEADERS },
    );
  }

  const url = new URL(req.url);
  const pick = (key: string): string | undefined => {
    const val = url.searchParams.get(key);
    return val === null || val === "" ? undefined : val;
  };

  const parsed = ProxyQuerySchema.safeParse({
    method: pick("method")?.trim().toLowerCase(),
    user: pick("user"),
    page: pick("page"),
    limit: pick("limit"),
    from: pick("from"),
    to: pick("to"),
    period: pick("period")?.trim().toLowerCase(),
    extended: pick("extended"),
  });

  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 6,
        code: "INVALID_PARAMS",
        message: "Invalid or disallowed Last.fm query parameters.",
      },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(parsed.data)) {
    if (v !== undefined) qs.set(k, String(v));
  }
  qs.set("api_key", auth.apiKey);
  qs.set("format", "json");

  const fetchImpl = deps.fetchImpl ?? fetch;
  let upstreamRes: Response;
  try {
    upstreamRes = await fetchImpl(`${UPSTREAM_ENDPOINT}?${qs.toString()}`, {
      method: "GET",
      cache: "no-store",
      headers: {
        "User-Agent": USER_AGENT,
      },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    const isTimeout =
      err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    console.error("[api/lastfm] upstream fetch failed", {
      method: parsed.data.method,
      reason: isTimeout ? "timeout" : err instanceof Error ? err.name : "network_error",
    });
    return NextResponse.json(
      {
        error: isTimeout ? 504 : 502,
        code: isTimeout ? "UPSTREAM_TIMEOUT" : "UPSTREAM_FETCH_ERROR",
        message: isTimeout
          ? "Upstream Last.fm request timed out."
          : "Upstream Last.fm network request failed.",
      },
      { status: isTimeout ? 504 : 502, headers: NO_STORE_HEADERS },
    );
  }

  const rawText = await upstreamRes.text();
  try {
    const data = JSON.parse(rawText) as Record<string, unknown>;
    return NextResponse.json(data, {
      status: upstreamRes.status,
      headers: NO_STORE_HEADERS,
    });
  } catch {
    console.error("[api/lastfm] upstream returned non-JSON", {
      method: parsed.data.method,
      upstreamStatus: upstreamRes.status,
    });
    return NextResponse.json(
      {
        error: 502,
        code: "UPSTREAM_INVALID_JSON",
        message: `Upstream Last.fm returned invalid JSON (HTTP ${upstreamRes.status}).`,
      },
      { status: 502, headers: NO_STORE_HEADERS },
    );
  }
}

export async function GET(req: Request): Promise<NextResponse> {
  return handleLastFmProxyGet(req);
}
