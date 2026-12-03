import { z } from "zod";

export const SOURCE_ID = {
  lastfm: 0,
  listenbrainz: 1,
  spotify_extended: 2,
  apple_music: 3,
  youtube_music: 4,
  deezer_gdpr: 5,
  amazon_music: 6,
  rockbox: 7,
  maloja: 8,
  plex: 9,
  csv_import: 10,
} as const;

export type SourceId = (typeof SOURCE_ID)[keyof typeof SOURCE_ID];

export const SOURCE_LABELS: Record<SourceId, string> = {
  0: "lastfm",
  1: "listenbrainz",
  2: "spotify_extended",
  3: "apple_music",
  4: "youtube_music",
  5: "deezer_gdpr",
  6: "amazon_music",
  7: "rockbox",
  8: "maloja",
  9: "plex",
  10: "csv_import",
};

export const PLAY_FLAGS = {
  UNTIMESTAMPED: 1 << 0,
  PROBABLE_DUP: 1 << 1,
  SKIPPED: 1 << 2,
  SHUFFLE: 1 << 3,
  LOVED: 1 << 4,
  EXACT_MS: 1 << 5,
} as const;

export interface PlayRow {
  id?: number;
  profileId: string;
  uts: number;
  trackId: number;
  sourceId: SourceId;
  flags: number;
  msPlayed?: number;
}

export interface TrackDictRow {
  id?: number;
  rawKey: string;
  artist: string;
  album: string;
  track: string;
  displayArtist?: string;
  displayAlbum?: string;
  displayTrack?: string;
  canonArtistKey: string;
  canonAlbumKey: string;
  canonTrackKey: string;
  extractedEdition?: string;
  artistMbid?: string;
  albumMbid?: string;
  trackMbid?: string;
  isrc?: string;
  spotifyTrackId?: string;
  albumArtUrl?: string;
}

export interface LovedTrackRow {
  key: string;
  profileId: string;
  artist: string;
  track: string;
  canonArtistKey: string;
  canonTrackKey: string;
  lovedUts: number;
}

export interface SyncStateRow {
  profileId: string;
  provider: "lastfm" | "listenbrainz" | "file";
  username: string;
  displayName?: string;
  avatarUrl?: string;
  isPro?: boolean;
  registeredUts?: number;
  totalReported?: number;
  lastSyncedUts: number;
  oldestSyncedUts: number;
  lastAnchorToUts?: number;
  nextPageToFetch?: number;
  totalPagesLastRun?: number;
  completedFullSync: boolean;
  updatedAt: number;
}

export interface UserNormalizationRule {
  id: string;
  scope: "artist" | "album" | "track";
  matchType: "exact" | "regex";
  pattern: string;
  replacement: string;
  enabled: boolean;
}

export const UserNormalizationRuleSchema = z.object({
  id: z.string().min(1),
  scope: z.enum(["artist", "album", "track"]),
  matchType: z.enum(["exact", "regex"]),
  pattern: z.string().min(1),
  replacement: z.string(),
  enabled: z.boolean(),
});

export type ViewMode = "canonical" | "raw";
export type EntityType = "artist" | "album" | "track";
export type SortBasis =
  | "scrobbles"
  | "separate-days"
  | "consecutive-days"
  | "max-single-day"
  | "earliest"
  | "latest";

export type PeriodPreset =
  | "all"
  | "7d"
  | "30d"
  | "90d"
  | "365d"
  | "year"
  | "custom";

export interface OlapFilter {
  viewMode: ViewMode;
  excludeDuplicates: boolean;
  includeUntimestamped: boolean;
  timezone: string;
  fromUts?: number;
  toUts?: number;
  search?: string;
  lovedOnly?: boolean;
}

export interface RankedEntity {
  key: string;
  name: string;
  subtitle?: string;
  count: number;
  rawCount: number;
  separateDays: number;
  maxConsecutiveDays: number;
  maxSingleDay: number;
  firstUts: number;
  lastUts: number;
  artUrl?: string;
  mergedVariants: number;
}

export interface BentoCategorySummary {
  totalUnique: number;
  prevUnique: number | null;
  deltaPct: number | null;
  sparkline: number[];
  top: RankedEntity[];
}

export interface BentoPeriodReport {
  label: string;
  fromUts: number;
  toUts: number;
  totalPlays: number;
  prevPlays: number | null;
  playsDeltaPct: number | null;
  artists: BentoCategorySummary;
  albums: BentoCategorySummary;
  tracks: BentoCategorySummary;
}

export interface OverviewStats {
  totalPlays: number;
  rawPlays: number;
  uniqueArtists: number;
  uniqueAlbums: number;
  uniqueTracks: number;
  lovedCount: number;
  untimestampedCount: number;
  probableDupCount: number;
  activeDays: number;
  avgPerActiveDay: number;
  longestDayStreak: number;
  currentDayStreak: number;
  firstUts: number;
  lastUts: number;
  mergedRemasterCount: number;
}

export interface TimelineBucket {
  label: string;
  uts: number;
  count: number;
}

export interface ExplorerPlayItem {
  id: number;
  uts: number;
  artist: string;
  album: string;
  track: string;
  canonArtistKey: string;
  canonAlbumKey: string;
  canonTrackKey: string;
  extractedEdition?: string;
  sourceId: SourceId;
  flags: number;
  msPlayed?: number;
  artUrl?: string;
}

export interface ExplorerPageResult {
  total: number;
  items: ExplorerPlayItem[];
}

export interface MergedGroupSample {
  canonKey: string;
  displayName: string;
  artist: string;
  totalPlays: number;
  variants: Array<{ rawTrack: string; rawAlbum: string; count: number }>;
}

export interface NowPlayingTrack {
  artist: string;
  album: string;
  track: string;
  artUrl?: string;
  url?: string;
}

export interface InstantPreviewData {
  provider: "lastfm" | "listenbrainz";
  username: string;
  displayName?: string;
  avatarUrl?: string;
  isPro?: boolean;
  registeredUts?: number;
  totalReported: number;
  lovedTotal?: number;
  nowPlaying?: NowPlayingTrack;
  topArtists: Array<{ name: string; playcount: number; artUrl?: string }>;
  topAlbums: Array<{ name: string; artist: string; playcount: number; artUrl?: string }>;
  topTracks: Array<{ name: string; artist: string; playcount: number; artUrl?: string }>;
  recentSample: Array<{ artist: string; album: string; track: string; uts: number; artUrl?: string }>;
}

export interface SyncProgressEvent {
  phase: "preview" | "loved" | "scrobbles" | "indexing" | "done" | "paused" | "error";
  fetchedPages: number;
  totalPages: number;
  fetchedPlays: number;
  totalReported: number;
  reqPerSec: number;
  etaSeconds: number;
  message?: string;
  errorCode?: number;
}

export type ExportFormat =
  | "csv"
  | "tsv"
  | "json"
  | "ndjson"
  | "listenbrainz"
  | "parquet"
  | "backup_gz";

export interface ExportOptions {
  format: ExportFormat;
  scope: "all" | "filtered" | "delta";
  fromUts?: number;
  toUts?: number;
  includeUntimestamped?: boolean;
  includeCanonicalColumns: boolean;
  includeBom: boolean;
  timezone: string;
  viewMode: ViewMode;
  excludeDuplicates: boolean;
  lovedOnly?: boolean;
  search?: string;
}
