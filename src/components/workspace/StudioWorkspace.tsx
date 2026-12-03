"use client";

import * as Comlink from "comlink";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  BentoPeriodReport,
  MergedGroupSample,
  OverviewStats,
  TimelineBucket,
} from "@/core/domain/ledger";
import { DICTIONARIES } from "@/core/i18n/dictionaries";
import { parseUserInput } from "@/core/ingestion/input-parser";
import { fetchInstantPreview, LastFmApiError } from "@/core/ingestion/lastfm-client";
import { fetchListenBrainzPreview } from "@/core/ingestion/listenbrainz-client";
import type { LastFmProxyStatus } from "@/lib/lastfm-proxy-auth";
import { fetchProxyStatusOnce } from "@/lib/proxy-status-client";
import { getAnalyticsWorker } from "@/lib/worker-client";
import { useAppStore } from "@/stores/app-store";
import { TopBar } from "@/components/layout/TopBar";
import { UniversalEntry } from "@/components/sync/UniversalEntry";
import { SyncProgressHud } from "@/components/sync/SyncProgressHud";
import { BentoOverview } from "@/components/reports/BentoOverview";
import { ActivityCharts } from "@/components/reports/ActivityCharts";
import { ScrobbleExplorer } from "@/components/explorer/ScrobbleExplorer";
import { ExportModal } from "@/components/export/ExportModal";
import { SettingsDrawer } from "@/components/settings/SettingsDrawer";

interface StudioWorkspaceProps {
  initialInput?: string;
}

export function StudioWorkspace({ initialInput }: StudioWorkspaceProps) {
  const locale = useAppStore((s) => s.locale);
  const theme = useAppStore((s) => s.theme);
  const viewMode = useAppStore((s) => s.viewMode);
  const excludeDuplicates = useAppStore((s) => s.excludeDuplicates);
  const includeUntimestamped = useAppStore((s) => s.includeUntimestamped);
  const timezone = useAppStore((s) => s.timezone);
  const accessPin = useAppStore((s) => s.accessPin);
  const proxyStatus = useAppStore((s) => s.proxyStatus);
  const dupWindowSec = useAppStore((s) => s.dupWindowSec);
  const activeProfileId = useAppStore((s) => s.activeProfileId);
  const activeUsername = useAppStore((s) => s.activeUsername);
  const activeProvider = useAppStore((s) => s.activeProvider);
  const preview = useAppStore((s) => s.preview);
  const hasLocalData = useAppStore((s) => s.hasLocalData);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const activeTab = useAppStore((s) => s.activeTab);
  const periodPreset = useAppStore((s) => s.periodPreset);
  const selectedYear = useAppStore((s) => s.selectedYear);
  const customFrom = useAppStore((s) => s.customFrom);
  const customTo = useAppStore((s) => s.customTo);

  const setActiveProfile = useAppStore((s) => s.setActiveProfile);
  const setPreview = useAppStore((s) => s.setPreview);
  const setSyncState = useAppStore((s) => s.setSyncState);
  const setSyncProgress = useAppStore((s) => s.setSyncProgress);
  const setSyncError = useAppStore((s) => s.setSyncError);
  const setNowPlaying = useAppStore((s) => s.setNowPlaying);
  const setLocalIndexMeta = useAppStore((s) => s.setLocalIndexMeta);
  const setAvailableYears = useAppStore((s) => s.setAvailableYears);
  const setProxyStatus = useAppStore((s) => s.setProxyStatus);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const getBaseFilter = useAppStore((s) => s.getBaseFilter);

  const t = DICTIONARIES[locale];

  const [isBusy, setIsBusy] = useState(false);
  const [overview, setOverview] = useState<OverviewStats | null>(null);
  const [report, setReport] = useState<BentoPeriodReport | null>(null);
  const [timeline, setTimeline] = useState<TimelineBucket[]>([]);
  const [clock, setClock] = useState<number[][] | null>(null);
  const [mergedSamples, setMergedSamples] = useState<MergedGroupSample[]>([]);
  const lastLoadedInitialRef = useRef<string | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    document.documentElement.lang = locale;
  }, [theme, locale]);

  // Single deduplicated status fetch per browser session (safe under StrictMode)
  useEffect(() => {
    let cancelled = false;
    fetchProxyStatusOnce().then((status) => {
      if (!cancelled && status) setProxyStatus(status);
    });
    return () => {
      cancelled = true;
    };
  }, [setProxyStatus]);

  const resolveProxyStatus = useCallback(async (): Promise<LastFmProxyStatus | null> => {
    if (proxyStatus) return proxyStatus;
    const status = await fetchProxyStatusOnce();
    if (status) setProxyStatus(status);
    return status;
  }, [proxyStatus, setProxyStatus]);

  const preflightLastFmProxy = useCallback(
    (status: LastFmProxyStatus | null): boolean => {
      const trimmedPin = accessPin.trim();
      if (status?.mode === "disabled") {
        setSyncError({ code: 503, message: t.proxyDisabledDesc });
        return false;
      }
      if (status?.mode === "locked") {
        setSyncError({ code: 403, message: t.proxyLockedDesc });
        return false;
      }
      if (status?.requiresPin && !trimmedPin) {
        setSyncError({ code: 401, message: t.pinRequiredDesc });
        return false;
      }
      return true;
    },
    [accessPin, setSyncError, t.pinRequiredDesc, t.proxyDisabledDesc, t.proxyLockedDesc],
  );

  const runSync = useCallback(
    async (
      provider: "lastfm" | "listenbrainz",
      username: string,
      mode: "full" | "delta" | "resume",
      meta?: { totalReported?: number; registeredUts?: number; avatarUrl?: string; isPro?: boolean },
    ) => {
      const worker = getAnalyticsWorker();
      setIsBusy(true);
      setSyncError(null);

      try {
        if (provider === "listenbrainz") {
          const res = await worker.startListenBrainzSync(
            { username, mode: mode === "delta" ? "delta" : "full", dupWindowSec, timezone },
            Comlink.proxy((ev) => setSyncProgress(ev)),
          );
          setSyncState(res.syncState ?? null);
          setLocalIndexMeta(res.hasData, res.years);
        } else {
          const status = await resolveProxyStatus();
          if (!preflightLastFmProxy(status)) {
            return;
          }
          const trimmedPin = accessPin.trim();
          const res = await worker.startLastFmSync(
            {
              username,
              accessPin: trimmedPin || undefined,
              mode,
              dupWindowSec,
              timezone,
              totalReported: meta?.totalReported,
              registeredUts: meta?.registeredUts,
              avatarUrl: meta?.avatarUrl,
              isPro: meta?.isPro,
            },
            Comlink.proxy((ev) => setSyncProgress(ev)),
          );
          if (res.nowPlaying) setNowPlaying(res.nowPlaying);
          setSyncState(res.syncState ?? null);
          setLocalIndexMeta(res.hasData, res.years);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        const code = err instanceof LastFmApiError ? err.code : undefined;
        setSyncError({
          code,
          message: err instanceof Error ? err.message : "Sync failed",
        });
      } finally {
        setIsBusy(false);
      }
    },
    [
      accessPin,
      dupWindowSec,
      preflightLastFmProxy,
      resolveProxyStatus,
      setLocalIndexMeta,
      setNowPlaying,
      setSyncError,
      setSyncProgress,
      setSyncState,
      timezone,
    ],
  );

  const handleLoadUser = useCallback(
    async (raw: string) => {
      const parsed = parseUserInput(raw);
      if (!parsed.ok) {
        setSyncError({ message: `Invalid input (${parsed.reason})` });
        return;
      }

      const { provider, username } = parsed;
      const profileId = `${provider}:${username.toLowerCase()}`;
      setActiveProfile({ profileId, username, provider });
      setPreview(null);
      setLocalIndexMeta(false, []);
      setIsBusy(true);

      const worker = getAnalyticsWorker();
      try {
        const cached = await worker.loadProfileFromDb(profileId, timezone);
        if (cached.hasData) {
          setSyncState(cached.syncState ?? null);
          setLocalIndexMeta(true, cached.years);
        }

        let previewMeta:
          | { totalReported?: number; registeredUts?: number; avatarUrl?: string; isPro?: boolean }
          | undefined;

        if (provider === "lastfm") {
          const status = await resolveProxyStatus();
          if (!preflightLastFmProxy(status)) {
            setIsBusy(false);
            return;
          }
          const trimmedPin = accessPin.trim();
          const prev = await fetchInstantPreview(username, {
            accessPin: trimmedPin || undefined,
          });
          setPreview(prev);
          previewMeta = {
            totalReported: prev.totalReported,
            registeredUts: prev.registeredUts,
            avatarUrl: prev.avatarUrl,
            isPro: prev.isPro,
          };
        } else {
          const prev = await fetchListenBrainzPreview(username);
          setPreview(prev);
          previewMeta = { totalReported: prev.totalReported };
        }

        if (cached.hasData && cached.syncState?.completedFullSync) {
          await runSync(provider, username, "delta", previewMeta);
        } else if (cached.hasData && cached.syncState && !cached.syncState.completedFullSync) {
          await runSync(provider, username, "resume", previewMeta);
        } else {
          await runSync(provider, username, "full", previewMeta);
        }
      } catch (err) {
        const code = err instanceof LastFmApiError ? err.code : undefined;
        setSyncError({
          code,
          message: err instanceof Error ? err.message : "Failed to load profile",
        });
        setIsBusy(false);
      }
    },
    [
      accessPin,
      preflightLastFmProxy,
      resolveProxyStatus,
      runSync,
      setActiveProfile,
      setLocalIndexMeta,
      setPreview,
      setSyncError,
      setSyncState,
      timezone,
    ],
  );

  const importBytesIntoStudio = useCallback(
    async (fileName: string, bytes: Uint8Array) => {
      setIsBusy(true);
      setSyncError(null);
      try {
        const res = await getAnalyticsWorker().importFile({
          fileName,
          bytes,
          dupWindowSec,
          timezone,
        });
        setActiveProfile({
          profileId: res.profileId,
          username: res.username,
          provider: res.syncState?.provider ?? "file",
        });
        setPreview({
          provider: "lastfm",
          username: res.username,
          displayName: res.username,
          totalReported: res.importedCount,
          topArtists: [],
          topAlbums: [],
          topTracks: [],
          recentSample: [],
        });
        setSyncState(res.syncState ?? null);
        setLocalIndexMeta(res.hasData, res.years);
      } catch (err) {
        setSyncError({
          message: err instanceof Error ? err.message : "Failed to import file",
        });
      } finally {
        setIsBusy(false);
      }
    },
    [dupWindowSec, setActiveProfile, setLocalIndexMeta, setPreview, setSyncError, setSyncState, timezone],
  );

  const handleImportFile = useCallback(
    async (file: File) => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await importBytesIntoStudio(file.name, bytes);
    },
    [importBytesIntoStudio],
  );

  const handleLoadDemo = useCallback(async () => {
    setIsBusy(true);
    setSyncError(null);
    try {
      const res = await fetch("/demo/sample-demo.scrobble-backup.json.gz");
      if (!res.ok) throw new Error(`Demo snapshot unavailable (HTTP ${res.status})`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      await importBytesIntoStudio("sample-demo.scrobble-backup.json.gz", bytes);
    } catch (err) {
      setSyncError({
        message: err instanceof Error ? err.message : "Failed to load demo snapshot",
      });
      setIsBusy(false);
    }
  }, [importBytesIntoStudio, setSyncError]);

  // Auto-load route parameter when arriving on or navigating between /u/[username]
  useEffect(() => {
    if (initialInput && lastLoadedInitialRef.current !== initialInput) {
      lastLoadedInitialRef.current = initialInput;
      queueMicrotask(() => {
        void handleLoadUser(initialInput);
      });
    }
  }, [initialInput, handleLoadUser]);

  // Refresh IANA-aware year pills when timezone changes
  useEffect(() => {
    if (!activeProfileId || !hasLocalData) return;
    let cancelled = false;
    getAnalyticsWorker()
      .getAvailableYears(activeProfileId, timezone)
      .then((yrs) => {
        if (!cancelled) setAvailableYears(yrs);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeProfileId, hasLocalData, timezone, setAvailableYears]);

  // Recompute Overview, Bento Report, Timeline, Clock & Canonical Inspector on filter/data change
  useEffect(() => {
    if (!activeProfileId || !hasLocalData) {
      return;
    }

    let cancelled = false;
    const worker = getAnalyticsWorker();
    const filter = getBaseFilter();

    Promise.all([
      worker.getOverviewStats(activeProfileId, filter),
      worker.getBentoPeriodReport(activeProfileId, periodPreset, filter, selectedYear),
      worker.getTimelineSeries(activeProfileId, periodPreset === "year" ? "month" : "year", filter),
      worker.getListeningClock(activeProfileId, filter),
      worker.getMergedRemasterSamples(activeProfileId, filter, 8),
    ])
      .then(([ov, rep, tl, clk, merged]) => {
        if (cancelled) return;
        setOverview(ov);
        setReport(rep);
        setTimeline(tl);
        setClock(clk);
        setMergedSamples(merged);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [
    activeProfileId,
    hasLocalData,
    dataVersion,
    viewMode,
    excludeDuplicates,
    includeUntimestamped,
    timezone,
    periodPreset,
    selectedYear,
    customFrom,
    customTo,
    getBaseFilter,
  ]);

  const showDashboard = Boolean(activeProfileId || preview || hasLocalData);
  const activeOverview = activeProfileId && hasLocalData ? overview : null;
  const activeReport = activeProfileId && hasLocalData ? report : null;
  const activeTimeline = activeProfileId && hasLocalData ? timeline : [];
  const activeClock = activeProfileId && hasLocalData ? clock : null;
  const activeMerged = activeProfileId && hasLocalData ? mergedSamples : [];

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <TopBar />

      <main className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6">
        <UniversalEntry
          onSubmitInput={handleLoadUser}
          onImportFile={handleImportFile}
          onLoadDemo={handleLoadDemo}
          isBusy={isBusy}
          compact={showDashboard}
        />

        {showDashboard ? (
          <>
            <SyncProgressHud
              onPause={() => getAnalyticsWorker().pauseSync()}
              onResume={() => {
                if (activeProvider && activeProvider !== "file" && activeUsername) {
                  void runSync(activeProvider, activeUsername, "resume");
                }
              }}
              onDeltaRefresh={() => {
                if (activeProvider && activeProvider !== "file" && activeUsername) {
                  void runSync(activeProvider, activeUsername, "delta");
                }
              }}
            />

            {hasLocalData && (
              <div className="flex gap-2 border-b border-[var(--border)] pb-2">
                <button
                  type="button"
                  onClick={() => setActiveTab("overview")}
                  className={`rounded-lg px-4 py-2 text-xs font-bold transition ${
                    activeTab === "overview"
                      ? "bg-[var(--text)] text-[var(--bg)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text)]"
                  }`}
                >
                  {t.tabOverview}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("explorer")}
                  className={`rounded-lg px-4 py-2 text-xs font-bold transition ${
                    activeTab === "explorer"
                      ? "bg-[var(--text)] text-[var(--bg)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text)]"
                  }`}
                >
                  {t.tabExplorer}
                </button>
              </div>
            )}

            {activeTab === "overview" ? (
              <div className="space-y-5">
                <BentoOverview overview={activeOverview} report={activeReport} preview={preview} />
                {hasLocalData && (
                  <ActivityCharts
                    timeline={activeTimeline}
                    clock={activeClock}
                    mergedSamples={activeMerged}
                  />
                )}
              </div>
            ) : (
              <ScrobbleExplorer />
            )}
          </>
        ) : (
          <p className="pt-4 text-center text-sm text-[var(--text-muted)]">{t.noDataYet}</p>
        )}
      </main>

      <ExportModal />
      <SettingsDrawer onImportBackup={handleImportFile} />
    </div>
  );
}
