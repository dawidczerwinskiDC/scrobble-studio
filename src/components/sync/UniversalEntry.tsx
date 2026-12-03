"use client";

import { useState, type DragEvent, type FormEvent } from "react";
import { ArrowRight, Play, Search, Upload } from "lucide-react";
import { DICTIONARIES } from "@/core/i18n/dictionaries";
import { useAppStore } from "@/stores/app-store";

interface UniversalEntryProps {
  onSubmitInput: (raw: string) => void;
  onImportFile: (file: File) => void;
  onLoadDemo: () => void;
  isBusy: boolean;
  compact?: boolean;
}

export function UniversalEntry({
  onSubmitInput,
  onImportFile,
  onLoadDemo,
  isBusy,
  compact = false,
}: UniversalEntryProps) {
  const locale = useAppStore((s) => s.locale);
  const hasLocalData = useAppStore((s) => s.hasLocalData);
  const t = DICTIONARIES[locale];

  const [value, setValue] = useState("");
  const [dragging, setDragging] = useState(false);

  const isSafari =
    typeof navigator !== "undefined" &&
    /^((?!chrome|android).)*safari/i.test(navigator.userAgent) &&
    !(window.matchMedia?.("(display-mode: standalone)").matches);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (value.trim()) onSubmitInput(value.trim());
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onImportFile(file);
  };

  return (
    <section
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      className={`rounded-2xl border transition ${
        dragging
          ? "border-[var(--accent-album)] bg-[var(--surface-elevated)]"
          : "border-[var(--border)] bg-[var(--surface)]"
      } ${compact ? "p-4" : "mx-auto max-w-3xl p-6 sm:p-10"}`}
    >
      {!compact && (
        <div className="mb-6">
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">{t.appName}</h1>
          <p className="mt-2 text-sm text-[var(--text-muted)]">{t.tagline}</p>
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
            aria-hidden="true"
          />
          <input
            id="universal-entry-input"
            name="profileInput"
            type="text"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={t.inputPlaceholder}
            aria-label={t.inputPlaceholder}
            className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] py-2.5 pr-4 pl-10 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-track)] focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={isBusy || !value.trim()}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--accent-artist)] px-5 py-2.5 text-sm font-bold text-black transition hover:opacity-90 disabled:opacity-50"
        >
          <span>{t.loadBtn}</span>
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--text-muted)]">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={isBusy}
            onClick={onLoadDemo}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--accent-album)]/60 bg-[var(--accent-album)]/10 px-2.5 py-1 font-semibold text-[var(--text)] hover:bg-[var(--accent-album)]/20 disabled:opacity-50"
          >
            <Play className="h-3 w-3 text-[var(--accent-album)]" aria-hidden="true" />
            <span>{t.tryDemo}</span>
          </button>
          <label
            htmlFor="universal-file-import"
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[var(--border)] px-2.5 py-1 font-medium text-[var(--text)] hover:bg-[var(--surface-elevated)]"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>CSV / JSON / .gz</span>
            <input
              id="universal-file-import"
              name="scrobbleFileImport"
              type="file"
              accept=".csv,.tsv,.json,.jsonl,.ndjson,.gz"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onImportFile(file);
              }}
            />
          </label>
        </div>
        <span>{t.dropHint}</span>
      </div>

      {isSafari && hasLocalData && (
        <p className="mt-3 rounded-lg border border-[var(--accent-gold)]/40 bg-[var(--accent-gold)]/10 px-3 py-2 text-xs text-[var(--text)]">
          {t.safariNotice}
        </p>
      )}
    </section>
  );
}
