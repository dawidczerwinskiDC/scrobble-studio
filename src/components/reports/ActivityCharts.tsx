"use client";

import type { MergedGroupSample, TimelineBucket } from "@/core/domain/ledger";
import { DICTIONARIES } from "@/core/i18n/dictionaries";
import { formatNumber } from "@/core/i18n/format";
import { useAppStore } from "@/stores/app-store";

interface ActivityChartsProps {
  timeline: TimelineBucket[];
  clock: number[][] | null;
  mergedSamples: MergedGroupSample[];
}

const WEEKDAYS_EN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WEEKDAYS_PL = ["Pon", "Wt", "Śr", "Czw", "Pt", "Sob", "Nd"];

export function ActivityCharts({
  timeline,
  clock,
  mergedSamples,
}: ActivityChartsProps) {
  const locale = useAppStore((s) => s.locale);
  const t = DICTIONARIES[locale];
  const weekdays = locale === "pl" ? WEEKDAYS_PL : WEEKDAYS_EN;

  const maxTimeline = Math.max(1, ...timeline.map((b) => b.count));
  const maxClock = clock ? Math.max(1, ...clock.flat()) : 1;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {/* Timeline Bar Chart */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h3 className="text-sm font-bold text-[var(--text)]">{t.timelineTitle}</h3>
        <div className="mt-4 flex h-44 items-end gap-1 overflow-x-auto pb-2">
          {timeline.map((bucket) => (
            <div
              key={bucket.label}
              className="group flex min-w-[14px] flex-1 flex-col items-center justify-end h-full"
              title={`${bucket.label}: ${formatNumber(bucket.count, locale)}`}
            >
              <div
                className="w-full rounded-t bg-[var(--accent-track)]/80 transition group-hover:bg-[var(--accent-album)]"
                style={{
                  height: `${Math.max(4, Math.round((bucket.count / maxTimeline) * 100))}%`,
                }}
              />
              <span className="font-mono-num mt-1 truncate text-[9px] text-[var(--text-muted)]">
                {bucket.label.length > 4 ? bucket.label.slice(2) : bucket.label}
              </span>
            </div>
          ))}
          {timeline.length === 0 && (
            <div className="flex h-full w-full items-center justify-center text-xs text-[var(--text-muted)]">
              —
            </div>
          )}
        </div>
      </section>

      {/* 24h x 7d Listening Clock Heatmap */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h3 className="text-sm font-bold text-[var(--text)]">{t.clockTitle}</h3>
        {clock ? (
          <div className="mt-4 space-y-1.5 overflow-x-auto">
            {clock.map((row, dayIdx) => (
              <div key={dayIdx} className="flex items-center gap-1">
                <span className="w-8 shrink-0 text-[10px] font-semibold text-[var(--text-muted)]">
                  {weekdays[dayIdx]}
                </span>
                <div
                  className="grid flex-1 gap-0.5"
                  style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}
                >
                  {row.map((val, hr) => {
                    const alpha = val === 0 ? 0.08 : 0.18 + (val / maxClock) * 0.82;
                    return (
                      <div
                        key={hr}
                        title={`${weekdays[dayIdx]} ${hr}:00 — ${formatNumber(val, locale)}`}
                        className="h-4 rounded-[3px]"
                        style={{
                          backgroundColor: `rgba(72, 229, 168, ${alpha.toFixed(2)})`,
                        }}
                      />
                    );
                  })}
                </div>
              </div>
            ))}
            <div className="flex justify-between pl-9 text-[10px] text-[var(--text-muted)] font-mono-num">
              <span>00:00</span>
              <span>06:00</span>
              <span>12:00</span>
              <span>18:00</span>
              <span>23:00</span>
            </div>
          </div>
        ) : (
          <div className="flex h-44 items-center justify-center text-xs text-[var(--text-muted)]">
            —
          </div>
        )}
      </section>

      {/* Canonical Merge Inspector */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 lg:col-span-2">
        <h3 className="text-sm font-bold text-[var(--text)]">{t.canonicalInspectorTitle}</h3>
        {mergedSamples.length > 0 ? (
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
            {mergedSamples.map((group) => (
              <div
                key={group.canonKey}
                className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3 text-xs"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <div className="truncate font-bold text-[var(--text)]">
                    {group.displayName}{" "}
                    <span className="font-normal text-[var(--text-muted)]">— {group.artist}</span>
                  </div>
                  <span className="font-mono-num shrink-0 font-bold text-[var(--accent-gold)]">
                    {formatNumber(group.totalPlays, locale)} {t.playsUnit}
                  </span>
                </div>
                <ul className="mt-2 space-y-1 text-[11px] text-[var(--text-muted)]">
                  {group.variants.slice(0, 4).map((v, i) => (
                    <li key={i} className="flex justify-between gap-2">
                      <span className="truncate">{v.rawTrack}</span>
                      <span className="font-mono-num shrink-0">{v.count}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-2 text-xs text-[var(--text-muted)]">{t.canonicalInspectorEmpty}</p>
        )}
      </section>
    </div>
  );
}
