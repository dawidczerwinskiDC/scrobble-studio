"use client";

import { AlertTriangle, Pause, Play, Radio, RefreshCw } from "lucide-react";
import { DICTIONARIES } from "@/core/i18n/dictionaries";
import { formatNumber } from "@/core/i18n/format";
import { useAppStore } from "@/stores/app-store";

interface SyncProgressHudProps {
  onPause: () => void;
  onResume: () => void;
  onDeltaRefresh: () => void;
}

export function SyncProgressHud({
  onPause,
  onResume,
  onDeltaRefresh,
}: SyncProgressHudProps) {
  const locale = useAppStore((s) => s.locale);
  const syncProgress = useAppStore((s) => s.syncProgress);
  const syncState = useAppStore((s) => s.syncState);
  const syncError = useAppStore((s) => s.syncError);
  const nowPlaying = useAppStore((s) => s.nowPlaying);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);

  const t = DICTIONARIES[locale];
  const isRunning =
    syncProgress !== null &&
    ["preview", "loved", "scrobbles", "indexing"].includes(syncProgress.phase);
  const pct =
    syncProgress && syncProgress.totalPages > 0
      ? Math.min(100, Math.round((syncProgress.fetchedPages / syncProgress.totalPages) * 100))
      : 0;

  const errorDisplay = (() => {
    if (!syncError) return null;
    switch (syncError.code) {
      case 401:
        return { title: t.pinRequiredTitle, desc: t.pinRequiredDesc, showSettings: true };
      case 403:
        return { title: t.proxyLockedTitle, desc: t.proxyLockedDesc, showSettings: true };
      case 503:
        return { title: t.proxyDisabledTitle, desc: t.proxyDisabledDesc, showSettings: true };
      case 26:
      case 10:
        return { title: t.keySuspendedTitle, desc: `${t.keySuspendedDesc} (${syncError.message})`, showSettings: true };
      case 29:
        return { title: t.rateLimitTitle, desc: `${t.rateLimitDesc} (${syncError.message})`, showSettings: false };
      default:
        return { title: syncError.message, desc: syncError.message, showSettings: false };
    }
  })();

  return (
    <div className="space-y-3">
      {nowPlaying && (
        <div className="flex items-center gap-3 rounded-xl border border-[var(--accent-album)]/40 bg-[var(--accent-album)]/10 px-4 py-2.5 text-xs">
          <Radio className="h-4 w-4 shrink-0 animate-pulse text-[var(--accent-album)]" aria-hidden="true" />
          {nowPlaying.artUrl && (
            <img
              src={nowPlaying.artUrl}
              alt={nowPlaying.album || nowPlaying.track}
              crossOrigin="anonymous"
              className="h-8 w-8 rounded object-cover"
            />
          )}
          <div className="min-w-0 flex-1">
            <span className="font-bold text-[var(--accent-album)]">{t.nowPlaying}: </span>
            <span className="font-semibold text-[var(--text)]">{nowPlaying.track}</span>
            <span className="text-[var(--text-muted)]"> — {nowPlaying.artist}</span>
          </div>
        </div>
      )}

      {errorDisplay && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--danger)]/50 bg-[var(--danger)]/10 px-4 py-3 text-xs"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--danger)]" aria-hidden="true" />
            <div>
              <p className="font-bold text-[var(--text)]">{errorDisplay.title}</p>
              {errorDisplay.desc !== errorDisplay.title && (
                <p className="mt-0.5 text-[var(--text-muted)]">{errorDisplay.desc}</p>
              )}
            </div>
          </div>
          {errorDisplay.showSettings && (
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 font-semibold text-[var(--text)] hover:bg-[var(--surface-elevated)]"
            >
              {t.openSettings}
            </button>
          )}
        </div>
      )}

      {(isRunning || syncState) && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-[var(--text)]">
                {isRunning
                  ? t.syncing
                  : syncProgress?.phase === "paused"
                    ? t.syncPaused
                    : t.syncComplete}
              </span>
              {isRunning && syncProgress && (
                <span className="font-mono-num text-[var(--text-muted)]">
                  {t.pages}: {formatNumber(syncProgress.fetchedPages, locale)} /{" "}
                  {formatNumber(syncProgress.totalPages, locale)} ({pct}%) •{" "}
                  {syncProgress.reqPerSec} req/s • {t.eta}: {syncProgress.etaSeconds}s
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {isRunning ? (
                <button
                  type="button"
                  onClick={onPause}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs font-semibold hover:bg-[var(--surface-elevated)]"
                >
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t.pauseSync}</span>
                </button>
              ) : syncState && !syncState.completedFullSync ? (
                <button
                  type="button"
                  onClick={onResume}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-gold)] px-2.5 py-1 text-xs font-bold text-black hover:opacity-90"
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t.resumeSync}</span>
                </button>
              ) : (
                syncState &&
                syncState.provider !== "file" && (
                  <button
                    type="button"
                    onClick={onDeltaRefresh}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs font-semibold hover:bg-[var(--surface-elevated)]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t.deltaSync}</span>
                  </button>
                )
              )}
            </div>
          </div>

          {isRunning && (
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-elevated)]">
              <div
                className="h-full rounded-full bg-[var(--accent-album)] transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
