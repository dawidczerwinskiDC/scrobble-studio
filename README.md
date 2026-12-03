# Scrobble Studio

Local-first Last.fm & ListenBrainz analytics, dual-layer canonical remaster unification, and instant multi-format exporter built with Next.js 16, Dexie.js IndexedDB, Columnar TypedArray OLAP inside a Web Worker, and Tailwind CSS.

## Quick Start (Local Private Sync for `localhost:3000`)

```bash
pnpm install
cp .env.example .env.local
# Add LASTFM_API_KEY=... (server-only Pro API key) inside .env.local
pnpm dev
```

Open `http://localhost:3000`. The Last.fm key stays strictly on the Next.js server behind `/api/lastfm` and is never exposed in browser URLs, headers, or JS bundles.

## Public Deployment Safety (Vercel Hobby)

- When `LASTFM_API_KEY` is omitted, `/api/lastfm` returns `503` and the app operates cleanly in **ListenBrainz (`lb:<user>`) + Local File Import** mode with zero API keys required.
- Outside `localhost` (`NODE_ENV=production` or `VERCEL=1`), setting `LASTFM_API_KEY` without `APP_ACCESS_PIN` fails closed (`403`) so a paid Pro API key cannot be accidentally exposed publicly.

## Key Features (Phase 1 MVP)
- **Universal Entry:** Accepts Last.fm usernames (`rj`), full profile/library URLs, `lb:<user>` / ListenBrainz URLs, or drag-and-drop CSV/JSON/JSONL/`.scrobble-backup.json.gz` files.
- **Server-Only Last.fm Proxy + Local IndexedDB Sync:** Streams `user.getRecentTracks` (`limit=200`, anchored `to=`, Error 26 circuit breaker, exponential backoff on Error 29/16/8) via `/api/lastfm` directly into normalized `IndexedDB` (`plays` + `tracks` dictionary) with `<1s` incremental delta refreshes.
- **Dual-Layer Canonical Engine:** Instant toggle between `Canonical Work` (unifies `(2014 Remaster)` / `- 2014 Remaster` splits, Unicode NFKC CJK/Polish folding, `<=45s` duplicate shield, custom regex/alias rules) and `Exact Raw 1:1`.
- **Pro-Inspired Bento Reports & Virtualized Explorer:** Chromatic period KPI headers, sparklines, `#1` hero cards + `#2–#5` rankings, Listening Clock heatmap, Canonical Merge Inspector, and 60 FPS virtualized table over 100k+ plays.
- **1-Click Multi-Format Export Center:** RFC 4180 CSV/TSV (exact UTC + Local IANA + optional UTF-8 BOM), JSON, NDJSON, ListenBrainz JSONL, Apache Parquet, Excel `.xlsx`, portable SQLite `.db`, Obsidian Markdown, M3U8, XSPF, and `.scrobble-backup.json.gz`.

## Scripts
- `pnpm typecheck` — strict `tsc --noEmit`
- `pnpm lint` — ESLint check
- `pnpm test` — Vitest unit, proxy security & OLAP benchmark suite
- `pnpm build` — Next.js production build
- `pnpm dev` — local development server
