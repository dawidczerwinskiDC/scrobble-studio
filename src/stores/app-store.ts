"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import type {
  InstantPreviewData,
  NowPlayingTrack,
  OlapFilter,
  PeriodPreset,
  SyncProgressEvent,
  SyncStateRow,
  ViewMode,
} from "@/core/domain/ledger";
import { detectInitialLocale, type Locale } from "@/core/i18n/dictionaries";
import {
  getDefaultTimezone,
  getLocalDateRangeBounds,
  getLocalYearBounds,
} from "@/core/i18n/format";
import type { LastFmProxyStatus } from "@/lib/lastfm-proxy-auth";

export type ThemeMode = "dark" | "light";
export type ActiveTab = "overview" | "explorer";

interface AppState {
  // Persisted user preferences
  locale: Locale;
  theme: ThemeMode;
  viewMode: ViewMode;
  excludeDuplicates: boolean;
  includeUntimestamped: boolean;
  timezone: string;
  dupWindowSec: number;

  // Ephemeral session state (never persisted to localStorage)
  accessPin: string;
  proxyStatus: LastFmProxyStatus | null;
  activeProfileId: string | null;
  activeUsername: string | null;
  activeProvider: "lastfm" | "listenbrainz" | "file" | null;
  preview: InstantPreviewData | null;
  syncState: SyncStateRow | null;
  syncProgress: SyncProgressEvent | null;
  syncError: { code?: number; message: string } | null;
  nowPlaying: NowPlayingTrack | null;
  hasLocalData: boolean;
  availableYears: number[];
  dataVersion: number;

  // View controls (shared across Overview, Explorer & Filtered Export)
  activeTab: ActiveTab;
  periodPreset: PeriodPreset;
  selectedYear: number | undefined;
  customFrom: string;
  customTo: string;
  explorerSearch: string;
  explorerLovedOnly: boolean;
  exportModalOpen: boolean;
  settingsOpen: boolean;

  setLocale: (locale: Locale) => void;
  toggleLocale: () => void;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  setViewMode: (mode: ViewMode) => void;
  toggleViewMode: () => void;
  setExcludeDuplicates: (v: boolean) => void;
  setIncludeUntimestamped: (v: boolean) => void;
  setTimezone: (tz: string) => void;
  setAccessPin: (pin: string) => void;
  setProxyStatus: (status: LastFmProxyStatus | null) => void;
  setDupWindowSec: (sec: number) => void;

  setActiveProfile: (params: {
    profileId: string;
    username: string;
    provider: "lastfm" | "listenbrainz" | "file";
  }) => void;
  setPreview: (p: InstantPreviewData | null) => void;
  setSyncState: (s: SyncStateRow | null) => void;
  setSyncProgress: (p: SyncProgressEvent | null) => void;
  setSyncError: (err: { code?: number; message: string } | null) => void;
  setNowPlaying: (np: NowPlayingTrack | null) => void;
  setLocalIndexMeta: (hasData: boolean, years: number[]) => void;
  setAvailableYears: (years: number[]) => void;
  bumpDataVersion: () => void;

  setActiveTab: (tab: ActiveTab) => void;
  setPeriod: (preset: PeriodPreset, year?: number) => void;
  setCustomRange: (from: string, to: string) => void;
  setExplorerSearch: (q: string) => void;
  setExplorerLovedOnly: (v: boolean) => void;
  setExportModalOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  getBaseFilter: () => OlapFilter;
  getExplorerFilter: () => OlapFilter;
}

export function resolvePeriodBounds(
  preset: PeriodPreset,
  selectedYear: number | undefined,
  customFrom: string,
  customTo: string,
  timezone: string,
  nowSec = Math.floor(Date.now() / 1000),
): { fromUts?: number; toUts?: number } {
  switch (preset) {
    case "7d":
      return { fromUts: nowSec - 7 * 86400, toUts: nowSec };
    case "30d":
      return { fromUts: nowSec - 30 * 86400, toUts: nowSec };
    case "90d":
      return { fromUts: nowSec - 90 * 86400, toUts: nowSec };
    case "365d":
      return { fromUts: nowSec - 365 * 86400, toUts: nowSec };
    case "year":
      return selectedYear ? getLocalYearBounds(selectedYear, timezone) : {};
    case "custom":
      return getLocalDateRangeBounds(customFrom, customTo, timezone);
    case "all":
    default:
      return {};
  }
}

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      locale: detectInitialLocale(),
      theme: "dark",
      viewMode: "canonical",
      excludeDuplicates: true,
      includeUntimestamped: false,
      timezone: getDefaultTimezone(),
      dupWindowSec: 45,

      accessPin: "",
      proxyStatus: null,
      activeProfileId: null,
      activeUsername: null,
      activeProvider: null,
      preview: null,
      syncState: null,
      syncProgress: null,
      syncError: null,
      nowPlaying: null,
      hasLocalData: false,
      availableYears: [],
      dataVersion: 0,

      activeTab: "overview",
      periodPreset: "all",
      selectedYear: undefined,
      customFrom: "",
      customTo: "",
      explorerSearch: "",
      explorerLovedOnly: false,
      exportModalOpen: false,
      settingsOpen: false,

      setLocale: (locale) => set({ locale }),
      toggleLocale: () => set((s) => ({ locale: s.locale === "pl" ? "en" : "pl" })),
      setTheme: (theme) => set({ theme }),
      toggleTheme: () => set((s) => ({ theme: s.theme === "dark" ? "light" : "dark" })),
      setViewMode: (viewMode) => set({ viewMode }),
      toggleViewMode: () =>
        set((s) => ({ viewMode: s.viewMode === "canonical" ? "raw" : "canonical" })),
      setExcludeDuplicates: (excludeDuplicates) => set({ excludeDuplicates }),
      setIncludeUntimestamped: (includeUntimestamped) => set({ includeUntimestamped }),
      setTimezone: (timezone) => set({ timezone }),
      setAccessPin: (accessPin) => set({ accessPin }),
      setProxyStatus: (proxyStatus) => set({ proxyStatus }),
      setDupWindowSec: (dupWindowSec) => set({ dupWindowSec }),

      setActiveProfile: ({ profileId, username, provider }) =>
        set({
          activeProfileId: profileId,
          activeUsername: username,
          activeProvider: provider,
          syncError: null,
        }),
      setPreview: (preview) =>
        set((s) => ({
          preview,
          nowPlaying: preview?.nowPlaying ?? s.nowPlaying,
        })),
      setSyncState: (syncState) => set({ syncState }),
      setSyncProgress: (syncProgress) => set({ syncProgress }),
      setSyncError: (syncError) => set({ syncError }),
      setNowPlaying: (nowPlaying) => set({ nowPlaying }),
      setLocalIndexMeta: (hasLocalData, availableYears) =>
        set((s) => ({ hasLocalData, availableYears, dataVersion: s.dataVersion + 1 })),
      setAvailableYears: (availableYears) => set({ availableYears }),
      bumpDataVersion: () => set((s) => ({ dataVersion: s.dataVersion + 1 })),

      setActiveTab: (activeTab) => set({ activeTab }),
      setPeriod: (periodPreset, selectedYear) => set({ periodPreset, selectedYear }),
      setCustomRange: (customFrom, customTo) =>
        set({ periodPreset: "custom", customFrom, customTo }),
      setExplorerSearch: (explorerSearch) => set({ explorerSearch }),
      setExplorerLovedOnly: (explorerLovedOnly) => set({ explorerLovedOnly }),
      setExportModalOpen: (exportModalOpen) => set({ exportModalOpen }),
      setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
      getBaseFilter: () => {
        const s = get();
        const { fromUts, toUts } = resolvePeriodBounds(
          s.periodPreset,
          s.selectedYear,
          s.customFrom,
          s.customTo,
          s.timezone,
        );
        return {
          viewMode: s.viewMode,
          excludeDuplicates: s.excludeDuplicates,
          includeUntimestamped: s.includeUntimestamped,
          timezone: s.timezone,
          fromUts,
          toUts,
        };
      },
      getExplorerFilter: () => {
        const s = get();
        return {
          ...s.getBaseFilter(),
          search: s.explorerSearch.trim() || undefined,
          lovedOnly: s.explorerLovedOnly || undefined,
        };
      },
    }),
    {
      name: "scrobble-studio-prefs-v1",
      partialize: (s) => ({
        locale: s.locale,
        theme: s.theme,
        viewMode: s.viewMode,
        excludeDuplicates: s.excludeDuplicates,
        includeUntimestamped: s.includeUntimestamped,
        timezone: s.timezone,
        dupWindowSec: s.dupWindowSec,
      }),
    },
  ),
);
