import type { Locale } from "./dictionaries";

const dtfCache = new Map<string, Intl.DateTimeFormat>();
const offsetBucketCache = new Map<string, number>();
// UTC-day fast-path cache: stores fixed offset when start-of-day == end-of-day, or null on DST transition days
const dayOffsetCache = new Map<string, number | null>();

function computeRawOffsetSeconds(sampleUts: number, timezone: string): number {
  const parts = getFormatter(timezone).formatToParts(new Date(sampleUts * 1000));
  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const p of parts) {
    if (p.type === "year") year = Number(p.value);
    else if (p.type === "month") month = Number(p.value);
    else if (p.type === "day") day = Number(p.value);
    else if (p.type === "hour") hour = Number(p.value) % 24;
    else if (p.type === "minute") minute = Number(p.value);
    else if (p.type === "second") second = Number(p.value);
  }
  const localAsUtcSec = Math.floor(Date.UTC(year, month - 1, day, hour, minute, second) / 1000);
  return localAsUtcSec - sampleUts;
}

function getFormatter(timezone: string): Intl.DateTimeFormat {
  const key = timezone || "UTC";
  let fmt = dtfCache.get(key);
  if (!fmt) {
    try {
      fmt = new Intl.DateTimeFormat("en-CA", {
        timeZone: key,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      });
    } catch {
      fmt = new Intl.DateTimeFormat("en-CA", {
        timeZone: "UTC",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      });
    }
    dtfCache.set(key, fmt);
  }
  return fmt;
}

export function getTimezoneOffsetSeconds(uts: number, timezone: string): number {
  const tz = timezone || "UTC";
  if (tz === "UTC") return 0;

  const utcDay = Math.floor(uts / 86400);
  const dayKey = `${tz}:${utcDay}`;
  const dayCached = dayOffsetCache.get(dayKey);
  if (dayCached !== undefined && dayCached !== null) {
    return dayCached;
  }
  if (dayCached === undefined) {
    const startOff = computeRawOffsetSeconds(utcDay * 86400, tz);
    const endOff = computeRawOffsetSeconds(utcDay * 86400 + 86399, tz);
    if (dayOffsetCache.size > 50_000) dayOffsetCache.clear();
    if (startOff === endOff) {
      dayOffsetCache.set(dayKey, startOff);
      return startOff;
    }
    dayOffsetCache.set(dayKey, null);
  }

  const bucket = Math.floor(uts / 900);
  const cacheKey = `${tz}:${bucket}`;
  const cached = offsetBucketCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const offsetSec = computeRawOffsetSeconds(bucket * 900, tz);
  if (offsetBucketCache.size > 100_000) offsetBucketCache.clear();
  offsetBucketCache.set(cacheKey, offsetSec);
  return offsetSec;
}

/**
 * Converts a local wall-clock date/time in an IANA timezone to a UTC Unix timestamp in seconds.
 * Uses a 2-step offset convergence so boundaries around DST transitions resolve accurately.
 */
export function localWallTimeToUtcSec(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timezone: string,
): number {
  const approxUtc = Math.floor(Date.UTC(year, month - 1, day, hour, minute, second) / 1000);
  const offset1 = getTimezoneOffsetSeconds(approxUtc, timezone);
  const candidate = approxUtc - offset1;
  const offset2 = getTimezoneOffsetSeconds(candidate, timezone);
  return approxUtc - offset2;
}

export function getLocalYearBounds(
  year: number,
  timezone: string,
): { fromUts: number; toUts: number } {
  const fromUts = localWallTimeToUtcSec(year, 1, 1, 0, 0, 0, timezone);
  const nextYearStart = localWallTimeToUtcSec(year + 1, 1, 1, 0, 0, 0, timezone);
  return {
    fromUts,
    toUts: nextYearStart - 1,
  };
}

export function getLocalDateRangeBounds(
  fromYmd: string,
  toYmd: string,
  timezone: string,
): { fromUts?: number; toUts?: number } {
  let fromUts: number | undefined;
  let toUts: number | undefined;

  const fromMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fromYmd.trim());
  if (fromMatch) {
    fromUts = localWallTimeToUtcSec(
      Number(fromMatch[1]),
      Number(fromMatch[2]),
      Number(fromMatch[3]),
      0,
      0,
      0,
      timezone,
    );
  }

  const toMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(toYmd.trim());
  if (toMatch) {
    const nextDay = new Date(
      Date.UTC(Number(toMatch[1]), Number(toMatch[2]) - 1, Number(toMatch[3]) + 1),
    );
    const nextStart = localWallTimeToUtcSec(
      nextDay.getUTCFullYear(),
      nextDay.getUTCMonth() + 1,
      nextDay.getUTCDate(),
      0,
      0,
      0,
      timezone,
    );
    toUts = nextStart - 1;
  }

  return { fromUts, toUts };
}

export function getLocalEpochDays(uts: number, timezone: string): number {
  const offset = getTimezoneOffsetSeconds(uts, timezone);
  return Math.floor((uts + offset) / 86400);
}

export interface LocalDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dayKey: number;
  epochDays: number;
  weekday: number;
  isoDate: string;
  isoDateTime: string;
}

export function getLocalDateParts(uts: number, timezone: string): LocalDateParts {
  const offset = getTimezoneOffsetSeconds(uts, timezone);
  const localSec = uts + offset;
  const d = new Date(localSec * 1000);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();
  const second = d.getUTCSeconds();
  const weekday = (d.getUTCDay() + 6) % 7;
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dayKey: year * 10000 + month * 100 + day,
    epochDays: Math.floor(localSec / 86400),
    weekday,
    isoDate: `${year}-${pad(month)}-${pad(day)}`,
    isoDateTime: `${year}-${pad(month)}-${pad(day)} ${pad(hour)}:${pad(minute)}:${pad(second)}`,
  };
}

export function formatUtcIso(uts: number): string {
  if (!uts) return "";
  return new Date(uts * 1000).toISOString();
}

export function formatNumber(n: number, locale: Locale): string {
  return new Intl.NumberFormat(locale === "pl" ? "pl-PL" : "en-US").format(n);
}

export function formatDateShort(uts: number, locale: Locale, timezone: string): string {
  if (!uts) return "—";
  try {
    return new Intl.DateTimeFormat(locale === "pl" ? "pl-PL" : "en-US", {
      timeZone: timezone || "UTC",
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(new Date(uts * 1000));
  } catch {
    return new Date(uts * 1000).toISOString().slice(0, 10);
  }
}

export function getDefaultTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}
