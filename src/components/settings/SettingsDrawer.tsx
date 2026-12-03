"use client";

import { useEffect, useState } from "react";
import { Plus, Trash2, Upload, X } from "lucide-react";
import type { UserNormalizationRule } from "@/core/domain/ledger";
import { DICTIONARIES } from "@/core/i18n/dictionaries";
import { getAnalyticsWorker, triggerBlobDownload } from "@/lib/worker-client";
import { useAppStore } from "@/stores/app-store";

interface SettingsDrawerProps {
  onImportBackup?: (file: File) => Promise<void>;
}

export function SettingsDrawer({ onImportBackup }: SettingsDrawerProps) {
  const open = useAppStore((s) => s.settingsOpen);
  const setOpen = useAppStore((s) => s.setSettingsOpen);
  const locale = useAppStore((s) => s.locale);
  const accessPin = useAppStore((s) => s.accessPin);
  const setAccessPin = useAppStore((s) => s.setAccessPin);
  const proxyStatus = useAppStore((s) => s.proxyStatus);
  const timezone = useAppStore((s) => s.timezone);
  const setTimezone = useAppStore((s) => s.setTimezone);
  const dupWindowSec = useAppStore((s) => s.dupWindowSec);
  const setDupWindowSec = useAppStore((s) => s.setDupWindowSec);
  const activeProfileId = useAppStore((s) => s.activeProfileId);
  const activeUsername = useAppStore((s) => s.activeUsername);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const setLocalIndexMeta = useAppStore((s) => s.setLocalIndexMeta);

  const t = DICTIONARIES[locale];

  const [rules, setRules] = useState<UserNormalizationRule[]>([]);
  const [newScope, setNewScope] = useState<UserNormalizationRule["scope"]>("track");
  const [newMatchType, setNewMatchType] = useState<UserNormalizationRule["matchType"]>("regex");
  const [newPattern, setNewPattern] = useState("");
  const [newReplacement, setNewReplacement] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    getAnalyticsWorker()
      .getUserRules()
      .then(setRules)
      .catch(() => {});
  }, [open]);

  if (!open) return null;

  const persistRules = async (next: UserNormalizationRule[]) => {
    setBusy(true);
    try {
      setRules(next);
      await getAnalyticsWorker().saveUserRules(activeProfileId, next, timezone);
      bumpDataVersion();
    } finally {
      setBusy(false);
    }
  };

  const handleDupWindowChange = async (rawVal: number) => {
    const clamped = Math.max(0, Math.min(300, Math.floor(Number.isFinite(rawVal) ? rawVal : 0)));
    setDupWindowSec(clamped);
    if (!activeProfileId) return;
    setBusy(true);
    try {
      await getAnalyticsWorker().recomputeDuplicates(activeProfileId, clamped, timezone);
      bumpDataVersion();
    } finally {
      setBusy(false);
    }
  };

  const handleAddRule = async () => {
    if (!newPattern.trim()) return;
    const rule: UserNormalizationRule = {
      id: `rule_${Date.now()}`,
      scope: newScope,
      matchType: newMatchType,
      pattern: newPattern,
      replacement: newReplacement,
      enabled: true,
    };
    setNewPattern("");
    setNewReplacement("");
    await persistRules([...rules, rule]);
  };

  const handleDownloadBackup = async () => {
    if (!activeProfileId) return;
    const res = await getAnalyticsWorker().generateExport(
      activeProfileId,
      activeUsername ?? "backup",
      {
        format: "backup_gz",
        scope: "all",
        includeCanonicalColumns: true,
        includeBom: false,
        timezone,
        viewMode: "canonical",
        excludeDuplicates: false,
      },
    );
    triggerBlobDownload(res.bytes, res.filename, res.mimeType);
  };

  const handleClearDb = async () => {
    if (!activeProfileId) return;
    await getAnalyticsWorker().clearProfile(activeProfileId);
    setLocalIndexMeta(false, []);
    setOpen(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
    >
      <div className="h-full w-full max-w-lg overflow-y-auto border-l border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 id="settings-title" className="text-lg font-extrabold">
            {t.settingsTitle}
          </h2>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close settings"
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-elevated)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 space-y-5 text-xs">
          {/* Server-Only Last.fm Proxy Status & Optional PIN */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-[var(--text)]">{t.proxyStatusTitle}</span>
              <span className="font-mono-num rounded bg-[var(--surface-elevated)] px-2 py-0.5 text-[10px] font-semibold uppercase text-[var(--text-muted)]">
                {proxyStatus?.mode ?? "..."}
              </span>
            </div>
            <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">
              {proxyStatus?.mode === "local"
                ? t.proxyModeLocal
                : proxyStatus?.mode === "pin"
                  ? t.proxyModePin
                  : proxyStatus?.mode === "locked"
                    ? t.proxyModeLocked
                    : t.proxyModeDisabled}
            </p>
            {(proxyStatus?.requiresPin || accessPin.length > 0) && (
              <div className="mt-3">
                <label htmlFor="proxy-access-pin" className="font-bold text-[var(--text)]">
                  {t.pinLabel}
                </label>
                <input
                  id="proxy-access-pin"
                  name="proxyAccessPin"
                  type="password"
                  value={accessPin}
                  onChange={(e) => setAccessPin(e.target.value)}
                  placeholder={t.pinPlaceholder}
                  className="font-mono-num mt-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs"
                />
                <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">{t.pinHelp}</p>
              </div>
            )}
          </div>

          {/* Timezone & Duplicate Shield */}
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-4 sm:grid-cols-2">
            <div>
              <label htmlFor="settings-tz" className="font-bold">
                {t.timezoneLabel}
              </label>
              <input
                id="settings-tz"
                name="settingsTimezone"
                type="text"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="font-mono-num mt-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label htmlFor="dup-sec" className="font-bold">
                Duplicate window (s)
              </label>
              <input
                id="dup-sec"
                name="dupWindowSec"
                type="number"
                min={0}
                max={300}
                value={dupWindowSec}
                onChange={(e) => void handleDupWindowChange(Number(e.target.value))}
                className="font-mono-num mt-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
              />
            </div>
          </div>

          {/* Custom Canonical Rules */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-4">
            <h3 className="font-bold">{t.rulesTitle}</h3>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <select
                id="rule-scope"
                name="ruleScope"
                aria-label="Rule scope"
                value={newScope}
                onChange={(e) => setNewScope(e.target.value as UserNormalizationRule["scope"])}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs"
              >
                <option value="artist">Artist</option>
                <option value="album">Album</option>
                <option value="track">Track</option>
              </select>
              <select
                id="rule-match-type"
                name="ruleMatchType"
                aria-label="Rule match type"
                value={newMatchType}
                onChange={(e) =>
                  setNewMatchType(e.target.value as UserNormalizationRule["matchType"])
                }
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs"
              >
                <option value="regex">Regex</option>
                <option value="exact">Exact</option>
              </select>
              <input
                id="rule-pattern"
                name="rulePattern"
                type="text"
                aria-label="Rule pattern"
                value={newPattern}
                onChange={(e) => setNewPattern(e.target.value)}
                placeholder="Pattern (e.g. \\s*\\(Live\\)$)"
                className="font-mono-num col-span-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
              />
              <input
                id="rule-replacement"
                name="ruleReplacement"
                type="text"
                aria-label="Rule replacement"
                value={newReplacement}
                onChange={(e) => setNewReplacement(e.target.value)}
                placeholder="Replacement (empty to strip)"
                className="font-mono-num col-span-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
              />
            </div>
            <button
              type="button"
              disabled={busy || !newPattern.trim()}
              onClick={handleAddRule}
              className="mt-2 inline-flex items-center gap-1 rounded-lg bg-[var(--accent-artist)] px-3 py-1.5 font-bold text-black disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.addRule}</span>
            </button>

            <ul className="mt-3 space-y-1.5">
              {rules.map((r) => (
                <li
                  key={r.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5"
                >
                  <label htmlFor={`rule-toggle-${r.id}`} className="flex min-w-0 flex-1 items-center gap-2">
                    <input
                      id={`rule-toggle-${r.id}`}
                      name={`ruleToggle_${r.id}`}
                      type="checkbox"
                      checked={r.enabled}
                      onChange={() =>
                        persistRules(
                          rules.map((x) => (x.id === r.id ? { ...x, enabled: !x.enabled } : x)),
                        )
                      }
                    />
                    <span className="font-mono-num truncate">
                      [{r.scope}/{r.matchType}] {r.pattern} → &quot;{r.replacement}&quot;
                    </span>
                  </label>
                  <button
                    type="button"
                    aria-label="Delete rule"
                    onClick={() => persistRules(rules.filter((x) => x.id !== r.id))}
                    className="text-[var(--danger)] hover:opacity-80"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          </div>

          {/* Backup & Maintenance */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-4">
            <h3 className="font-bold">{t.backupTitle}</h3>
            <p className="mt-1 text-[11px] text-[var(--text-muted)]">{t.backupDesc}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {onImportBackup && (
                <label
                  htmlFor="settings-restore-backup"
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 font-semibold text-[var(--text)] hover:bg-[var(--surface-elevated)]"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t.restoreBackup}</span>
                  <input
                    id="settings-restore-backup"
                    name="restoreBackupFile"
                    type="file"
                    accept=".gz,.json"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        void onImportBackup(file).then(() => setOpen(false));
                      }
                    }}
                  />
                </label>
              )}
              {activeProfileId && (
                <>
                  <button
                    type="button"
                    onClick={handleDownloadBackup}
                    className="rounded-lg bg-[var(--accent-album)] px-3 py-1.5 font-bold text-black"
                  >
                    {t.downloadBackup}
                  </button>
                  <button
                    type="button"
                    onClick={handleClearDb}
                    className="rounded-lg border border-[var(--danger)] px-3 py-1.5 font-semibold text-[var(--danger)]"
                  >
                    {t.clearLocalDb}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
