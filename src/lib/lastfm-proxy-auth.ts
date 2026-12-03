import { createHash, timingSafeEqual } from "node:crypto";

export type LastFmProxyMode = "local" | "pin" | "disabled" | "locked";

export interface LastFmProxyStatus {
  enabled: boolean;
  requiresPin: boolean;
  mode: LastFmProxyMode;
}

export type ProxyAuthResult =
  | { ok: true; apiKey: string; mode: "local" | "pin" }
  | {
      ok: false;
      status: 401 | 403 | 503;
      code: "PIN_REQUIRED" | "LASTFM_PROXY_LOCKED" | "LASTFM_PROXY_DISABLED";
      errorCode: 401 | 403 | 503;
      message: string;
    };

/**
 * Checks strictly whether an HTTP Host header refers to loopback.
 * Handles ports and IPv6 bracket notation (e.g. "localhost:3000", "127.0.0.1:3099", "[::1]:3000").
 */
export function isLocalHostHeader(hostHeader: string | null): boolean {
  if (!hostHeader) return false;
  const trimmed = hostHeader.trim().toLowerCase();
  if (!trimmed) return false;

  let hostname: string;
  if (trimmed.startsWith("[")) {
    const closeIdx = trimmed.indexOf("]");
    if (closeIdx === -1) return false;
    const rest = trimmed.slice(closeIdx + 1);
    if (rest && !/^:\d+$/.test(rest)) return false;
    hostname = trimmed.slice(1, closeIdx);
  } else {
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx !== -1) {
      if (trimmed.indexOf(":", colonIdx + 1) !== -1) return false;
      const port = trimmed.slice(colonIdx + 1);
      if (!/^\d+$/.test(port)) return false;
      hostname = trimmed.slice(0, colonIdx);
    } else {
      hostname = trimmed;
    }
  }

  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

export function getLastFmProxyStatus(
  hostHeader: string | null,
  env: NodeJS.ProcessEnv = process.env,
): LastFmProxyStatus {
  const apiKey = env.LASTFM_API_KEY?.trim() ?? "";
  if (!apiKey) {
    return { enabled: false, requiresPin: false, mode: "disabled" };
  }

  const pin = env.APP_ACCESS_PIN?.trim() ?? "";
  if (pin.length > 0) {
    return { enabled: true, requiresPin: true, mode: "pin" };
  }

  if (env.NODE_ENV !== "production" && env.VERCEL !== "1" && isLocalHostHeader(hostHeader)) {
    return { enabled: true, requiresPin: false, mode: "local" };
  }

  return { enabled: false, requiresPin: false, mode: "locked" };
}

export function verifyPinConstantTime(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const providedDigest = createHash("sha256").update(provided, "utf8").digest();
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

export function assertProxyAuthorized(
  req: Request,
  env: NodeJS.ProcessEnv = process.env,
): ProxyAuthResult {
  const status = getLastFmProxyStatus(req.headers.get("host"), env);
  const apiKey = env.LASTFM_API_KEY?.trim() ?? "";

  if (status.mode === "disabled") {
    return {
      ok: false,
      status: 503,
      code: "LASTFM_PROXY_DISABLED",
      errorCode: 503,
      message:
        "Last.fm proxy is not configured on this instance. Use ListenBrainz or drop a local CSV/JSON/backup file.",
    };
  }

  if (status.mode === "locked") {
    return {
      ok: false,
      status: 403,
      code: "LASTFM_PROXY_LOCKED",
      errorCode: 403,
      message: "Last.fm proxy is locked outside localhost unless APP_ACCESS_PIN is configured.",
    };
  }

  if (status.mode === "pin") {
    const providedPin = req.headers.get("x-studio-pin")?.trim() ?? "";
    const expectedPin = env.APP_ACCESS_PIN?.trim() ?? "";
    if (!verifyPinConstantTime(providedPin, expectedPin)) {
      return {
        ok: false,
        status: 401,
        code: "PIN_REQUIRED",
        errorCode: 401,
        message: "Valid access PIN required.",
      };
    }
    return { ok: true, apiKey, mode: "pin" };
  }

  return { ok: true, apiKey, mode: "local" };
}
