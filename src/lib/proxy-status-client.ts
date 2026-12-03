import type { LastFmProxyStatus } from "@/lib/lastfm-proxy-auth";

let cachedStatus: LastFmProxyStatus | null = null;
let inFlightPromise: Promise<LastFmProxyStatus | null> | null = null;

/**
 * Deduplicates GET /api/lastfm/status to at most 1 network request per browser session,
 * eliminating StrictMode + multi-hook mount duplicate requests.
 */
export async function fetchProxyStatusOnce(): Promise<LastFmProxyStatus | null> {
  if (cachedStatus) return cachedStatus;
  if (inFlightPromise) return inFlightPromise;

  inFlightPromise = fetch("/api/lastfm/status", { cache: "no-store" })
    .then(async (res) => {
      if (!res.ok) return null;
      const data = (await res.json()) as LastFmProxyStatus;
      cachedStatus = data;
      return data;
    })
    .catch(() => null)
    .finally(() => {
      inFlightPromise = null;
    });

  return inFlightPromise;
}

export function resetProxyStatusCache(): void {
  cachedStatus = null;
  inFlightPromise = null;
}
