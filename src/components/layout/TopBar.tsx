"use client";

import Link from "next/link";
import { Download, Globe, Moon, Settings, Sparkles, Sun, Table2 } from "lucide-react";
import { DICTIONARIES } from "@/core/i18n/dictionaries";
import { useAppStore } from "@/stores/app-store";

export const APP_NAME = "Scrobble Studio";

export function TopBar() {
  const locale = useAppStore((s) => s.locale);
  const theme = useAppStore((s) => s.theme);
  const viewMode = useAppStore((s) => s.viewMode);
  const hasLocalData = useAppStore((s) => s.hasLocalData);
  const toggleLocale = useAppStore((s) => s.toggleLocale);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const toggleViewMode = useAppStore((s) => s.toggleViewMode);
  const setExportModalOpen = useAppStore((s) => s.setExportModalOpen);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);

  const t = DICTIONARIES[locale];

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg)]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <Link
          href="/"
          className="flex items-center gap-2.5 text-base font-bold tracking-tight text-[var(--text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-track)]"
        >
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-artist)] text-black font-black text-sm">
            SS
          </span>
          <span>{APP_NAME}</span>
        </Link>

        <nav className="flex flex-wrap items-center gap-2" aria-label="Workspace controls">
          <button
            type="button"
            onClick={toggleViewMode}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold transition hover:bg-[var(--surface-elevated)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-artist)]"
            title={viewMode === "canonical" ? t.canonicalMode : t.rawMode}
          >
            {viewMode === "canonical" ? (
              <>
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent-album)]" aria-hidden="true" />
                <span>{t.canonicalMode}</span>
              </>
            ) : (
              <>
                <Table2 className="h-3.5 w-3.5 text-[var(--accent-gold)]" aria-hidden="true" />
                <span>{t.rawMode}</span>
              </>
            )}
          </button>

          {hasLocalData && (
            <button
              type="button"
              onClick={() => setExportModalOpen(true)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[var(--accent-album)] px-3 py-1.5 text-xs font-bold text-black transition hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.exportBtn}</span>
            </button>
          )}

          <button
            type="button"
            onClick={toggleLocale}
            aria-label={t.langToggle}
            className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-semibold hover:bg-[var(--surface-elevated)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-track)]"
          >
            <Globe className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{locale.toUpperCase()}</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={t.themeToggle}
            className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2 hover:bg-[var(--surface-elevated)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-track)]"
          >
            {theme === "dark" ? (
              <Sun className="h-4 w-4 text-[var(--accent-gold)]" aria-hidden="true" />
            ) : (
              <Moon className="h-4 w-4 text-[var(--accent-artist)]" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label={t.settingsBtn}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-semibold hover:bg-[var(--surface-elevated)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-track)]"
          >
            <Settings className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{t.settingsBtn}</span>
          </button>
        </nav>
      </div>
    </header>
  );
}
