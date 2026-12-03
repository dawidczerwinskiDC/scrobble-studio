import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { assertProxyAuthorized } from "@/lib/lastfm-proxy-auth";

const RequestSchema = z.object({
  token: z.string().min(4).max(128),
});

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

/**
 * Optional OAuth session exchange strictly for users who enabled
 * "Hide recent listening information" (Last.fm Error 17).
 * Requires server-only LASTFM_API_KEY and LASTFM_API_SECRET env vars.
 */
export async function POST(req: Request) {
  const auth = assertProxyAuthorized(req);
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.message, code: auth.code },
      { status: auth.status, headers: NO_STORE_HEADERS },
    );
  }

  const apiSecret = process.env.LASTFM_API_SECRET?.trim();
  if (!apiSecret) {
    return NextResponse.json(
      { error: "Private profile OAuth is not configured on this server." },
      { status: 501, headers: NO_STORE_HEADERS },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400, headers: NO_STORE_HEADERS });
  }

  const parsed = RequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid token" }, { status: 400, headers: NO_STORE_HEADERS });
  }

  const params: Record<string, string> = {
    api_key: auth.apiKey,
    method: "auth.getSession",
    token: parsed.data.token,
  };

  const sigInput =
    Object.keys(params)
      .sort()
      .map((k) => `${k}${params[k]}`)
      .join("") + apiSecret;
  const apiSig = createHash("md5").update(sigInput, "utf8").digest("hex");

  const qs = new URLSearchParams({ ...params, api_sig: apiSig, format: "json" });
  try {
    const res = await fetch(`https://ws.audioscrobbler.com/2.0/?${qs.toString()}`, {
      method: "GET",
      cache: "no-store",
      headers: {
        "User-Agent": "ScrobbleStudio/1.0 (private-local-analytics)",
      },
      signal: AbortSignal.timeout(15_000),
    });

    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok || data.error) {
      return NextResponse.json(
        { error: data.message ?? "Last.fm session exchange failed" },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    return NextResponse.json(data, { headers: NO_STORE_HEADERS });
  } catch {
    return NextResponse.json(
      { error: "Upstream Last.fm session request failed" },
      { status: 502, headers: NO_STORE_HEADERS },
    );
  }
}
