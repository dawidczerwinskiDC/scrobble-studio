import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { handleLastFmProxyGet } from "@/app/api/lastfm/route";
import { getLastFmProxyStatus, isLocalHostHeader } from "@/lib/lastfm-proxy-auth";

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

describe("api/lastfm fail-closed proxy", () => {
  it("validates loopback Host headers strictly", () => {
    expect(isLocalHostHeader("localhost:3000")).toBe(true);
    expect(isLocalHostHeader("127.0.0.1:3099")).toBe(true);
    expect(isLocalHostHeader("[::1]:3000")).toBe(true);
    expect(isLocalHostHeader("localhost.attacker.com")).toBe(false);
    expect(isLocalHostHeader("scrobble.vercel.app")).toBe(false);
    expect(isLocalHostHeader(null)).toBe(false);
  });

  it("returns 503 when LASTFM_API_KEY is not configured", async () => {
    const fetchMock = vi.fn();
    const req = new Request("http://localhost:3000/api/lastfm?method=user.getinfo&user=rj", {
      headers: { host: "localhost:3000" },
    });

    const res = await handleLastFmProxyGet(req, {
      env: { NODE_ENV: "development" } as NodeJS.ProcessEnv,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(res.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      getLastFmProxyStatus("localhost:3000", { NODE_ENV: "development" } as NodeJS.ProcessEnv),
    ).toEqual({
      enabled: false,
      requiresPin: false,
      mode: "disabled",
    });
  });

  it("fails closed with 403 in production or Vercel without APP_ACCESS_PIN", async () => {
    const fetchMock = vi.fn();
    const prodReq = new Request("https://app.vercel.app/api/lastfm?method=user.getinfo&user=rj", {
      headers: { host: "app.vercel.app" },
    });

    const prodRes = await handleLastFmProxyGet(prodReq, {
      env: { NODE_ENV: "production", LASTFM_API_KEY: "pro-secret-key" } as NodeJS.ProcessEnv,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(prodRes.status).toBe(403);

    const vercelLocalHostHeaderReq = new Request(
      "http://localhost:3000/api/lastfm?method=user.getinfo&user=rj",
      { headers: { host: "localhost:3000" } },
    );
    const vercelRes = await handleLastFmProxyGet(vercelLocalHostHeaderReq, {
      env: { NODE_ENV: "development", VERCEL: "1", LASTFM_API_KEY: "pro-secret-key" } as NodeJS.ProcessEnv,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(vercelRes.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("enforces APP_ACCESS_PIN (401 on missing/wrong PIN, 200 on valid PIN) and strips client api_key + sk", async () => {
    const env = {
      NODE_ENV: "production",
      VERCEL: "1",
      LASTFM_API_KEY: "real-pro-key-123",
      APP_ACCESS_PIN: "987654",
    } as NodeJS.ProcessEnv;

    const noPinReq = new Request("https://app.vercel.app/api/lastfm?method=user.getinfo&user=rj", {
      headers: { host: "app.vercel.app" },
    });
    expect((await handleLastFmProxyGet(noPinReq, { env })).status).toBe(401);

    const wrongPinReq = new Request("https://app.vercel.app/api/lastfm?method=user.getinfo&user=rj", {
      headers: { host: "app.vercel.app", "x-studio-pin": "000000" },
    });
    expect((await handleLastFmProxyGet(wrongPinReq, { env })).status).toBe(401);

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ user: { name: "rj", playcount: "87410" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const okReq = new Request(
      "https://app.vercel.app/api/lastfm?method=user.getInfo&user=rj&api_key=spoofed_client_key&sk=unsigned_sk",
      {
        headers: { host: "app.vercel.app", "x-studio-pin": "987654" },
      },
    );
    const okRes = await handleLastFmProxyGet(okReq, {
      env,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(okRes.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [upstreamUrl, upstreamInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(upstreamUrl).toContain("method=user.getinfo");
    expect(upstreamUrl).toContain("api_key=real-pro-key-123");
    expect(upstreamUrl).not.toContain("spoofed_client_key");
    expect(upstreamUrl).not.toContain("unsigned_sk");
    expect((upstreamInit.headers as Record<string, string>)["User-Agent"]).toContain("ScrobbleStudio");
  });

  it("handles camelCase methods on localhost, blocks disallowed methods with 400, and returns distinct 504/502 upstream errors", async () => {
    const env = {
      NODE_ENV: "development",
      LASTFM_API_KEY: "dev-local-pro-key",
    } as NodeJS.ProcessEnv;

    const badMethodReq = new Request(
      "http://localhost:3000/api/lastfm?method=track.scrobble&user=rj",
      { headers: { host: "localhost:3000" } },
    );
    expect((await handleLastFmProxyGet(badMethodReq, { env })).status).toBe(400);

    const badLimitReq = new Request(
      "http://localhost:3000/api/lastfm?method=user.getrecenttracks&user=rj&limit=999",
      { headers: { host: "localhost:3000" } },
    );
    expect((await handleLastFmProxyGet(badLimitReq, { env })).status).toBe(400);

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const timeoutMock = vi.fn().mockRejectedValue(Object.assign(new Error("timeout"), { name: "TimeoutError" }));
    const timeoutRes = await handleLastFmProxyGet(
      new Request("http://[::1]:3000/api/lastfm?method=user.getRecentTracks&user=rj&limit=200", {
        headers: { host: "[::1]:3000" },
      }),
      { env, fetchImpl: timeoutMock as unknown as typeof fetch },
    );
    expect(timeoutRes.status).toBe(504);

    const htmlMock = vi.fn().mockResolvedValue(new Response("<html>503</html>", { status: 503 }));
    const htmlRes = await handleLastFmProxyGet(
      new Request("http://localhost:3000/api/lastfm?method=user.getinfo&user=rj", {
        headers: { host: "localhost:3000" },
      }),
      { env, fetchImpl: htmlMock as unknown as typeof fetch },
    );
    expect(htmlRes.status).toBe(502);

    errSpy.mockRestore();
  });

  it("contains zero NEXT_PUBLIC_LASTFM_API_KEY references and zero dead session route", () => {
    const srcRoot = join(process.cwd(), "src");
    const files = collectSourceFiles(srcRoot);
    const offending: string[] = [];
    for (const file of files) {
      const content = readFileSync(file, "utf8");
      if (content.includes("NEXT_PUBLIC_LASTFM_API_KEY")) {
        offending.push(file);
      }
    }
    expect(offending).toEqual([]);
    expect(existsSync(join(srcRoot, "app/api/lastfm/session/route.ts"))).toBe(false);
  });
});
