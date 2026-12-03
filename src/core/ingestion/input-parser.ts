export type ParsedInputResult =
  | { ok: true; provider: "lastfm" | "listenbrainz"; username: string }
  | { ok: false; reason: string };

const USERNAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

export function parseUserInput(raw: string): ParsedInputResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, reason: "EMPTY_INPUT" };
  }

  if (/^lb:/i.test(trimmed)) {
    const user = trimmed.slice(3).trim();
    if (USERNAME_RE.test(user)) {
      return { ok: true, provider: "listenbrainz", username: user };
    }
    return { ok: false, reason: "INVALID_LISTENBRAINZ_USER" };
  }

  const looksLikeUrl =
    /^https?:\/\//i.test(trimmed) ||
    /^(?:www\.)?(?:last\.fm|lastfm\.[a-z.]+|listenbrainz\.org|open\.spotify\.com)\//i.test(trimmed);

  if (looksLikeUrl) {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
      const url = new URL(withScheme);
      const host = url.hostname.toLowerCase();
      const segments = url.pathname.split("/").filter(Boolean);

      if (host.includes("last.fm") || host.includes("lastfm.")) {
        const userIdx = segments.findIndex((s) => s.toLowerCase() === "user");
        const candidate = userIdx >= 0 ? segments[userIdx + 1] : undefined;
        if (candidate && USERNAME_RE.test(decodeURIComponent(candidate))) {
          return { ok: true, provider: "lastfm", username: decodeURIComponent(candidate) };
        }
        return { ok: false, reason: "INVALID_LASTFM_URL" };
      }

      if (host.includes("listenbrainz.org")) {
        const userIdx = segments.findIndex((s) => s.toLowerCase() === "user");
        const candidate = userIdx >= 0 ? segments[userIdx + 1] : undefined;
        if (candidate && USERNAME_RE.test(decodeURIComponent(candidate))) {
          return { ok: true, provider: "listenbrainz", username: decodeURIComponent(candidate) };
        }
        return { ok: false, reason: "INVALID_LISTENBRAINZ_URL" };
      }

      return { ok: false, reason: "UNSUPPORTED_URL" };
    } catch {
      return { ok: false, reason: "INVALID_URL" };
    }
  }

  if (USERNAME_RE.test(trimmed)) {
    return { ok: true, provider: "lastfm", username: trimmed };
  }

  return { ok: false, reason: "INVALID_USERNAME" };
}
