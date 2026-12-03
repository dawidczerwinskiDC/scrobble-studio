"use client";

import { useState } from "react";
import { Download, X } from "lucide-react";
import type { ExportFormat, ExportOptions } from "@/core/domain/ledger";
import { DICTIONARIES } from "@/core/i18n/dictionaries";
import { getAnalyticsWorker, triggerBlobDownload } from "@/lib/worker-client";
import { useAppStore } from "@/stores/app-store";

const FORMATS: Array<{ id: ExportFormat; label: string; desc: string }> = [
  { id: "csv", label: "CSV (RFC 4180)", desc: "Excel / Pandas / R with exact UTC + IANA local time" },
  { id: "tsv", label: "TSV", desc: "Tab-separated UTF-8 table" },
  { id: "json", label: "JSON", desc: "Structured full metadata array" },
  { id: "ndjson", label: "NDJSON / JSONL", desc: "Streaming newline-delimited JSON" },
  { id: "listenbrainz", label: "ListenBrainz JSONL", desc: "Official ListenBrainz import schema" },
  { id: "parquet", label: "Apache Parquet", desc: "Columnar DuckDB / Polars binary (.parquet)" },
  { id: "backup_gz", label: "Studio Backup (.gz)", desc: "Gzipped lossless IndexedDB restore file" },
];

export function ExportModal() {
  const open = useAppStore((s) => s.exportModalOpen);
  const setOpen = useAppStore((s) => s.setExportModalOpen);
  const locale = useAppStore((s) => s.locale);
  const activeProfileId = useAppStore((s) => s.activeProfileId);
  const activeUsername = useAppStore((s) => s.activeUsername);
  const timezone = useAppStore((s) => s.timezone);
  const viewMode = useAppStore((s) => s.viewMode);
  const excludeDuplicates = useAppStore((s) => s.excludeDuplicates);
  const getExplorerFilter = useAppStore((s) => s.getExplorerFilter);

  const t = DICTIONARIES[locale];

  const [format, setFormat] = useState<ExportFormat>("csv");
  const [scope, setScope] = useState<ExportOptions["scope"]>("all");
  const [fromUts, setFromUts] = useState("");
  const [includeCanonicalColumns, setIncludeCanonicalColumns] = useState(true);
  const [includeBom, setIncludeBom] = useState(true);
  const [exportTz, setExportTz] = useState(timezone);
  const [busy, setBusy] = useState(false);

  if (!open || !activeProfileId) return null;

  const handleDownload = async () => {
    setBusy(true);
    try {
      const worker = getAnalyticsWorker();
      const activeFilter = getExplorerFilter();
      const options: ExportOptions =
        scope === "filtered"
          ? {
              format,
              scope,
              fromUts: activeFilter.fromUts,
              toUts: activeFilter.toUts,
              includeUntimestamped: activeFilter.includeUntimestamped,
              search: activeFilter.search,
              lovedOnly: activeFilter.lovedOnly,
              includeCanonicalColumns,
              includeBom,
              timezone: exportTz || timezone,
              viewMode,
              excludeDuplicates,
            }
          : {
              format,
              scope,
              fromUts: scope === "delta" && fromUts ? Number(fromUts) : undefined,
              includeCanonicalColumns,
              includeBom,
              timezone: exportTz || timezone,
              viewMode,
              excludeDuplicates,
            };

      const res = await worker.generateExport(activeProfileId, activeUsername ?? "user", options);
      triggerBlobDownload(res.bytes, res.filename, res.mimeType);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-title"
    >
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="export-title" className="text-lg font-extrabold">
              {t.exportTitle}
            </h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">{t.exportDesc}</p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close export modal"
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-elevated)] hover:text-[var(--text)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {FORMATS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFormat(f.id)}
              className={`rounded-xl border p-2.5 text-left transition ${
                format === f.id
                  ? "border-[var(--accent-album)] bg-[var(--accent-album)]/15"
                  : "border-[var(--border)] bg-[var(--bg)] hover:bg-[var(--surface-elevated)]"
              }`}
            >
              <div className="text-xs font-bold text-[var(--text)]">{f.label}</div>
              <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">{f.desc}</div>
            </button>
          ))}
        </div>

        <div className="mt-5 space-y-3 border-t border-[var(--border)] pt-4 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="export-scope" className="font-semibold">
              {t.exportScope}:
            </label>
            <select
              id="export-scope"
              name="exportScope"
              value={scope}
              onChange={(e) => setScope(e.target.value as ExportOptions["scope"])}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs"
            >
              <option value="all">{t.scopeAll}</option>
              <option value="filtered">{t.scopeFiltered}</option>
              <option value="delta">{t.scopeDelta}</option>
            </select>

            {scope === "delta" && (
              <input
                id="export-delta-uts"
                name="exportDeltaUts"
                type="number"
                value={fromUts}
                onChange={(e) => setFromUts(e.target.value)}
                placeholder="Unix timestamp (e.g. 1700000000)"
                className="font-mono-num rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs"
              />
            )}
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <label htmlFor="export-canon-cols" className="inline-flex cursor-pointer items-center gap-2">
              <input
                id="export-canon-cols"
                name="exportCanonicalColumns"
                type="checkbox"
                checked={includeCanonicalColumns}
                onChange={(e) => setIncludeCanonicalColumns(e.target.checked)}
              />
              <span>{t.exportCanonicalCols}</span>
            </label>

            {(format === "csv" || format === "tsv") && (
              <label htmlFor="export-utf8-bom" className="inline-flex cursor-pointer items-center gap-2">
                <input
                  id="export-utf8-bom"
                  name="exportUtf8Bom"
                  type="checkbox"
                  checked={includeBom}
                  onChange={(e) => setIncludeBom(e.target.checked)}
                />
                <span>{t.exportBom}</span>
              </label>
            )}
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="export-tz" className="font-semibold">
              {t.timezoneLabel}:
            </label>
            <input
              id="export-tz"
              name="exportTimezone"
              type="text"
              value={exportTz}
              onChange={(e) => setExportTz(e.target.value)}
              className="font-mono-num rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-xs"
            />
          </div>
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={handleDownload}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--accent-album)] px-5 py-2 text-sm font-bold text-black hover:opacity-90 disabled:opacity-50"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>{busy ? "..." : t.exportGenerate}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
