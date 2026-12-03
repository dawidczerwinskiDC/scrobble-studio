"use client";

import { useEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Heart, Search } from "lucide-react";
import {
  PLAY_FLAGS,
  SOURCE_LABELS,
  type EntityType,
  type ExplorerPlayItem,
  type RankedEntity,
  type SortBasis,
} from "@/core/domain/ledger";
import { DICTIONARIES } from "@/core/i18n/dictionaries";
import { formatNumber, formatUtcIso, getLocalDateParts } from "@/core/i18n/format";
import { getAnalyticsWorker } from "@/lib/worker-client";
import { useAppStore } from "@/stores/app-store";

type ExplorerMode = "artist" | "album" | "track" | "plays";

export function ScrobbleExplorer() {
  const locale = useAppStore((s) => s.locale);
  const timezone = useAppStore((s) => s.timezone);
  const activeProfileId = useAppStore((s) => s.activeProfileId);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const excludeDuplicates = useAppStore((s) => s.excludeDuplicates);
  const includeUntimestamped = useAppStore((s) => s.includeUntimestamped);
  const setExcludeDuplicates = useAppStore((s) => s.setExcludeDuplicates);
  const setIncludeUntimestamped = useAppStore((s) => s.setIncludeUntimestamped);
  const getBaseFilter = useAppStore((s) => s.getBaseFilter);
  const viewMode = useAppStore((s) => s.viewMode);

  const t = DICTIONARIES[locale];

  const [mode, setMode] = useState<ExplorerMode>("artist");
  const [sortBy, setSortBy] = useState<SortBasis>("scrobbles");
  const [search, setSearch] = useState("");
  const [lovedOnly, setLovedOnly] = useState(false);

  const [entities, setEntities] = useState<RankedEntity[]>([]);
  const [plays, setPlays] = useState<ExplorerPlayItem[]>([]);
  const [total, setTotal] = useState(0);

  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!activeProfileId) return;
    let cancelled = false;
    const worker = getAnalyticsWorker();
    const filter = {
      ...getBaseFilter(),
      search: search.trim() || undefined,
      lovedOnly,
    };

    const run = async () => {
      if (mode === "plays") {
        // Load virtualizable window of up to 5000 matching rows per query slice
        const res = await worker.queryRawPlays(activeProfileId, filter, 0, 5000);
        if (!cancelled) {
          setPlays(res.items);
          setTotal(res.total);
        }
      } else {
        const res = await worker.getRankedEntities(
          activeProfileId,
          mode as EntityType,
          sortBy,
          filter,
          1000,
          0,
        );
        if (!cancelled) {
          setEntities(res.items);
          setTotal(res.total);
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [
    activeProfileId,
    dataVersion,
    mode,
    sortBy,
    search,
    lovedOnly,
    viewMode,
    excludeDuplicates,
    includeUntimestamped,
    timezone,
    getBaseFilter,
  ]);

  const rowCount = mode === "plays" ? plays.length : entities.length;
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 48,
    overscan: 12,
  });

  return (
    <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["artist", t.uniqueArtists],
              ["album", t.uniqueAlbums],
              ["track", t.uniqueTracks],
              ["plays", t.totalScrobbles],
            ] as const
          ).map(([m, lbl]) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                mode === m
                  ? "bg-[var(--accent-artist)] text-black"
                  : "bg-[var(--surface-elevated)] text-[var(--text-muted)] hover:text-[var(--text)]"
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        <div className="font-mono-num text-xs text-[var(--text-muted)]">
          {formatNumber(total, locale)} rows
        </div>
      </div>

      {/* Filters Row */}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
            aria-hidden="true"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.searchPlaceholder}
            aria-label={t.searchPlaceholder}
            className="min-h-[38px] w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] py-1.5 pr-3 pl-9 text-xs text-[var(--text)]"
          />
        </div>

        {mode !== "plays" && (
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortBasis)}
            aria-label="Sort basis"
            className="min-h-[38px] rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 text-xs text-[var(--text)]"
          >
            <option value="scrobbles">{t.playsUnit}</option>
            <option value="separate-days">{t.activeDays}</option>
            <option value="consecutive-days">{t.longestStreak}</option>
            <option value="max-single-day">Max 1 day</option>
            <option value="earliest">Oldest first</option>
            <option value="latest">Newest first</option>
          </select>
        )}

        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-muted)]">
          <input
            type="checkbox"
            checked={lovedOnly}
            onChange={(e) => setLovedOnly(e.target.checked)}
          />
          <span>{t.filterLoved}</span>
        </label>

        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-muted)]">
          <input
            type="checkbox"
            checked={excludeDuplicates}
            onChange={(e) => setExcludeDuplicates(e.target.checked)}
          />
          <span>{t.filterDupes}</span>
        </label>

        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-muted)]">
          <input
            type="checkbox"
            checked={includeUntimestamped}
            onChange={(e) => setIncludeUntimestamped(e.target.checked)}
          />
          <span>{t.filterUntimestamped}</span>
        </label>
      </div>

      {/* Virtualized Scroll Table */}
      <div
        ref={scrollRef}
        className="mt-4 h-[520px] overflow-auto rounded-xl border border-[var(--border)] bg-[var(--bg)]"
      >
        <div
          style={{
            height: `${virtualizer.getTotalSize()}px`,
            position: "relative",
            width: "100%",
          }}
        >
          {virtualizer.getVirtualItems().map((vRow) => {
            if (mode === "plays") {
              const item = plays[vRow.index];
              if (!item) return null;
              const isLoved = (item.flags & PLAY_FLAGS.LOVED) !== 0;
              const isDup = (item.flags & PLAY_FLAGS.PROBABLE_DUP) !== 0;
              const localStr =
                item.uts > 0 ? getLocalDateParts(item.uts, timezone).isoDateTime : "Untimestamped";
              return (
                <div
                  key={vRow.key}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    height: `${vRow.size}px`,
                    transform: `translateY(${vRow.start}px)`,
                  }}
                  className="flex items-center gap-3 border-b border-[var(--border)] px-3 text-xs hover:bg-[var(--surface-elevated)]"
                >
                  <span
                    className="font-mono-num w-36 shrink-0 text-[11px] text-[var(--text-muted)]"
                    title={item.uts > 0 ? `${item.uts} (${formatUtcIso(item.uts)})` : "uts=0"}
                  >
                    {localStr}
                  </span>
                  <div className="min-w-0 flex-1">
                    <span className="font-semibold text-[var(--text)]">{item.track}</span>
                    <span className="text-[var(--text-muted)]"> — {item.artist}</span>
                    {item.album && (
                      <span className="hidden text-[var(--text-muted)] sm:inline">
                        {" "}
                        [{item.album}]
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {isLoved && (
                      <Heart className="h-3.5 w-3.5 fill-current text-[var(--danger)]" aria-label="Loved" />
                    )}
                    {isDup && (
                      <span className="rounded bg-[var(--accent-gold)]/20 px-1.5 py-0.5 text-[10px] font-bold text-[var(--accent-gold)]">
                        DUP
                      </span>
                    )}
                    <span className="rounded bg-[var(--surface-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                      {SOURCE_LABELS[item.sourceId]}
                    </span>
                  </div>
                </div>
              );
            }

            const ent = entities[vRow.index];
            if (!ent) return null;
            return (
              <div
                key={vRow.key}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  height: `${vRow.size}px`,
                  transform: `translateY(${vRow.start}px)`,
                }}
                className="flex items-center gap-3 border-b border-[var(--border)] px-3 text-xs hover:bg-[var(--surface-elevated)]"
              >
                <span className="font-mono-num w-10 shrink-0 text-right text-[var(--text-muted)]">
                  #{vRow.index + 1}
                </span>
                {ent.artUrl && (
                  <img
                    src={ent.artUrl}
                    alt={ent.name}
                    crossOrigin="anonymous"
                    loading="lazy"
                    className="h-8 w-8 shrink-0 rounded object-cover"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <span className="font-semibold text-[var(--text)]">{ent.name}</span>
                  {ent.subtitle && (
                    <span className="ml-1.5 text-[var(--text-muted)]">— {ent.subtitle}</span>
                  )}
                  {ent.mergedVariants > 1 && (
                    <span className="ml-2 rounded bg-[var(--accent-gold)]/20 px-1.5 py-0.5 text-[10px] font-bold text-[var(--accent-gold)]">
                      {ent.mergedVariants} editions
                    </span>
                  )}
                </div>
                <div className="font-mono-num flex shrink-0 items-center gap-4 text-[11px] text-[var(--text-muted)]">
                  <span>{ent.separateDays}d</span>
                  <span className="font-bold text-[var(--text)]">
                    {formatNumber(ent.count, locale)} {t.playsUnit}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
