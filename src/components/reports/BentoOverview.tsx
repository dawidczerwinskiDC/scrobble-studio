"use client";

import type {
  BentoCategorySummary,
  BentoPeriodReport,
  InstantPreviewData,
  OverviewStats,
} from "@/core/domain/ledger";
import { DICTIONARIES, type Locale } from "@/core/i18n/dictionaries";
import { formatDateShort, formatNumber } from "@/core/i18n/format";
import { useAppStore } from "@/stores/app-store";

interface BentoOverviewProps {
  overview: OverviewStats | null;
  report: BentoPeriodReport | null;
  preview: InstantPreviewData | null;
}

function BentoCard({
  title,
  badgeLabel,
  accentColor,
  data,
  locale,
  playsUnit,
}: {
  title: string;
  badgeLabel: string;
  accentColor: string;
  data: BentoCategorySummary;
  locale: Locale;
  playsUnit: string;
}) {
  const hero = data.top[0];
  const rest = data.top.slice(1, 5);
  const maxSpark = Math.max(1, ...data.sparkline);

  return (
    <article className="flex flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
      {/* Chromatic Header matching Last.fm Pro bento style */}
      <div
        className="flex items-end justify-between px-4 py-3 text-black"
        style={{ backgroundColor: accentColor }}
      >
        <div>
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider opacity-85">
            <span>{title}</span>
            {data.deltaPct !== null && (
              <span className="rounded-full bg-black/15 px-2 py-0.5 text-[11px] font-bold">
                {data.deltaPct >= 0 ? `+${data.deltaPct}%` : `${data.deltaPct}%`}
              </span>
            )}
          </div>
          <div className="font-mono-num mt-0.5 text-2xl font-black leading-none">
            {formatNumber(data.totalUnique, locale)}
          </div>
        </div>

        {/* 12-bucket mini sparkline */}
        <div className="flex h-8 items-end gap-0.5" aria-hidden="true">
          {data.sparkline.map((val, i) => (
            <span
              key={i}
              className="w-1.5 rounded-t-sm bg-black/75"
              style={{ height: `${Math.max(10, Math.round((val / maxSpark) * 100))}%` }}
            />
          ))}
        </div>
      </div>

      {/* #1 Hero Card */}
      <div className="relative flex min-h-[168px] flex-col justify-end overflow-hidden bg-[var(--surface-elevated)] p-4">
        {hero?.artUrl && (
          <img
            src={hero.artUrl}
            alt={hero.name}
            crossOrigin="anonymous"
            className="absolute inset-0 h-full w-full object-cover opacity-55"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent" />
        <div className="relative z-10 text-white">
          <span
            className="inline-block rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-black"
            style={{ backgroundColor: accentColor }}
          >
            {badgeLabel}
          </span>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <h3 className="truncate text-base font-extrabold">
              {hero ? `#1 ${hero.name}` : "—"}
            </h3>
            {hero && (
              <span className="font-mono-num shrink-0 text-xs font-semibold opacity-90">
                {formatNumber(hero.count, locale)} {playsUnit}
              </span>
            )}
          </div>
          {hero?.subtitle && (
            <p className="truncate text-xs text-white/75">{hero.subtitle}</p>
          )}
        </div>
      </div>

      {/* #2 - #5 Ranked Rows */}
      <ul className="divide-y divide-[var(--border)] px-4 py-1 text-xs">
        {rest.map((item, idx) => (
          <li key={item.key} className="flex items-center justify-between gap-2 py-2.5">
            <div className="min-w-0 flex-1">
              <span className="font-mono-num mr-2 text-[var(--text-muted)]">#{idx + 2}</span>
              <span className="font-semibold text-[var(--text)]">{item.name}</span>
              {item.subtitle && (
                <span className="ml-1.5 text-[var(--text-muted)]">· {item.subtitle}</span>
              )}
            </div>
            <span className="font-mono-num shrink-0 font-semibold text-[var(--text-muted)]">
              {formatNumber(item.count, locale)}
            </span>
          </li>
        ))}
        {rest.length === 0 && (
          <li className="py-4 text-center text-[var(--text-muted)]">—</li>
        )}
      </ul>
    </article>
  );
}

export function BentoOverview({ overview, report, preview }: BentoOverviewProps) {
  const locale = useAppStore((s) => s.locale);
  const timezone = useAppStore((s) => s.timezone);
  const availableYears = useAppStore((s) => s.availableYears);
  const periodPreset = useAppStore((s) => s.periodPreset);
  const selectedYear = useAppStore((s) => s.selectedYear);
  const customFrom = useAppStore((s) => s.customFrom);
  const customTo = useAppStore((s) => s.customTo);
  const setPeriod = useAppStore((s) => s.setPeriod);
  const setCustomRange = useAppStore((s) => s.setCustomRange);

  const t = DICTIONARIES[locale];

  // Build preview fallback BentoReport while initial sync is still streaming
  const displayReport: BentoPeriodReport | null =
    report ??
    (preview
      ? {
          label: "Preview",
          fromUts: 0,
          toUts: 0,
          totalPlays: preview.totalReported,
          prevPlays: null,
          playsDeltaPct: null,
          artists: {
            totalUnique: preview.topArtists.length,
            prevUnique: null,
            deltaPct: null,
            sparkline: Array(12).fill(1),
            top: preview.topArtists.slice(0, 5).map((a) => ({
              key: a.name,
              name: a.name,
              count: a.playcount,
              rawCount: a.playcount,
              separateDays: 0,
              maxConsecutiveDays: 0,
              maxSingleDay: 0,
              firstUts: 0,
              lastUts: 0,
              artUrl: a.artUrl,
              mergedVariants: 1,
            })),
          },
          albums: {
            totalUnique: preview.topAlbums.length,
            prevUnique: null,
            deltaPct: null,
            sparkline: Array(12).fill(1),
            top: preview.topAlbums.slice(0, 5).map((al) => ({
              key: `${al.artist}:${al.name}`,
              name: al.name,
              subtitle: al.artist,
              count: al.playcount,
              rawCount: al.playcount,
              separateDays: 0,
              maxConsecutiveDays: 0,
              maxSingleDay: 0,
              firstUts: 0,
              lastUts: 0,
              artUrl: al.artUrl,
              mergedVariants: 1,
            })),
          },
          tracks: {
            totalUnique: preview.topTracks.length,
            prevUnique: null,
            deltaPct: null,
            sparkline: Array(12).fill(1),
            top: preview.topTracks.slice(0, 5).map((tr) => ({
              key: `${tr.artist}:${tr.name}`,
              name: tr.name,
              subtitle: tr.artist,
              count: tr.playcount,
              rawCount: tr.playcount,
              separateDays: 0,
              maxConsecutiveDays: 0,
              maxSingleDay: 0,
              firstUts: 0,
              lastUts: 0,
              artUrl: tr.artUrl,
              mergedVariants: 1,
            })),
          },
        }
      : null);

  return (
    <div className="space-y-5">
      {/* Profile & KPI Header */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            {preview?.avatarUrl && (
              <img
                src={preview.avatarUrl}
                alt={preview.username}
                crossOrigin="anonymous"
                className="h-12 w-12 rounded-full border border-[var(--border)] object-cover"
              />
            )}
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-extrabold tracking-tight">
                  {preview?.displayName || preview?.username || "Profile"}
                </h2>
                {preview?.isPro && (
                  <span className="rounded bg-[var(--accent-gold)] px-1.5 py-0.5 text-[10px] font-black text-black">
                    PRO
                  </span>
                )}
              </div>
              {preview?.registeredUts && (
                <p className="text-xs text-[var(--text-muted)]">
                  {t.scrobblingSince} {formatDateShort(preview.registeredUts, locale, timezone)}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-6">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                {t.totalScrobbles}
              </div>
              <div className="font-mono-num text-lg font-black">
                {formatNumber(overview?.totalPlays ?? preview?.totalReported ?? 0, locale)}
              </div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                {t.uniqueArtists}
              </div>
              <div className="font-mono-num text-lg font-black text-[var(--accent-artist)]">
                {formatNumber(overview?.uniqueArtists ?? 0, locale)}
              </div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                {t.uniqueAlbums}
              </div>
              <div className="font-mono-num text-lg font-black text-[var(--accent-album)]">
                {formatNumber(overview?.uniqueAlbums ?? 0, locale)}
              </div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                {t.lovedTracks}
              </div>
              <div className="font-mono-num text-lg font-black">
                {formatNumber(overview?.lovedCount ?? 0, locale)}
              </div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                {t.longestStreak}
              </div>
              <div className="font-mono-num text-lg font-black">
                {overview ? `${overview.longestDayStreak}d` : "—"}
              </div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                {t.remastersMerged}
              </div>
              <div className="font-mono-num text-lg font-black text-[var(--accent-gold)]">
                {formatNumber(overview?.mergedRemasterCount ?? 0, locale)}
              </div>
            </div>
          </div>
        </div>

        {/* Period Selector Pills */}
        {overview && (
          <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-[var(--border)] pt-3">
            {(
              [
                ["all", t.periodAll],
                ["365d", t.period12m],
                ["90d", t.period90d],
                ["30d", t.period30d],
                ["7d", t.period7d],
              ] as const
            ).map(([preset, lbl]) => (
              <button
                key={preset}
                type="button"
                onClick={() => setPeriod(preset)}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                  periodPreset === preset
                    ? "bg-[var(--text)] text-[var(--bg)]"
                    : "bg-[var(--surface-elevated)] text-[var(--text-muted)] hover:text-[var(--text)]"
                }`}
              >
                {lbl}
              </button>
            ))}

            {availableYears.map((yr) => (
              <button
                key={yr}
                type="button"
                onClick={() => setPeriod("year", yr)}
                className={`font-mono-num rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                  periodPreset === "year" && selectedYear === yr
                    ? "bg-[var(--accent-artist)] text-black"
                    : "bg-[var(--surface-elevated)] text-[var(--text-muted)] hover:text-[var(--text)]"
                }`}
              >
                {yr}
              </button>
            ))}

            <div className="ml-auto flex items-center gap-1.5 text-xs">
              <input
                id="custom-from-date"
                name="customFromDate"
                type="date"
                aria-label="Custom start date"
                value={customFrom}
                onChange={(e) => setCustomRange(e.target.value, customTo)}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-xs text-[var(--text)]"
              />
              <span className="text-[var(--text-muted)]">—</span>
              <input
                id="custom-to-date"
                name="customToDate"
                type="date"
                aria-label="Custom end date"
                value={customTo}
                onChange={(e) => setCustomRange(customFrom, e.target.value)}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-xs text-[var(--text)]"
              />
            </div>
          </div>
        )}
      </section>

      {/* Pro Chromatic Bento Trio */}
      {displayReport && (
        <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <BentoCard
            title={t.uniqueArtists}
            badgeLabel={t.topArtist}
            accentColor="var(--accent-artist)"
            data={displayReport.artists}
            locale={locale}
            playsUnit={t.playsUnit}
          />
          <BentoCard
            title={t.uniqueAlbums}
            badgeLabel={t.topAlbum}
            accentColor="var(--accent-album)"
            data={displayReport.albums}
            locale={locale}
            playsUnit={t.playsUnit}
          />
          <BentoCard
            title={t.uniqueTracks}
            badgeLabel={t.topTrack}
            accentColor="var(--accent-track)"
            data={displayReport.tracks}
            locale={locale}
            playsUnit={t.playsUnit}
          />
        </section>
      )}
    </div>
  );
}
