# Scrobble Studio

Local-first music listening analytics, deterministic remaster/edition canonicalization, and instant client-side export built with Next.js 16, Dexie.js IndexedDB, a Comlink Web Worker (`TypedArray` columnar index), and Playwright E2E verification.

## Quick Start

```bash
pnpm install
pnpm dev
```

Open `http://127.0.0.1:3000` and click **Explore Live Demo** (no API key required) to load the compressed `.json.gz` dataset directly into IndexedDB via the Web Worker, or drop any Last.fm / ListenBrainz CSV, TSV, JSON, or JSONL export.

### Optional Private Last.fm Live Sync (Server-Only Proxy)

As of December 1, 2026, Last.fm requires an active Last.fm Pro subscription to create and use read API keys. Never expose a Last.fm API key with `NEXT_PUBLIC_`.

```bash
cp .env.example .env.local
# Add LASTFM_API_KEY=... (server-only Pro API key) inside .env.local
pnpm dev
```

- On `127.0.0.1` / `localhost` in dev mode, `/api/lastfm` injects `LASTFM_API_KEY` strictly server-side behind a read-only allowlist (`user.*`).
- On public deployments without `LASTFM_API_KEY`, `/api/lastfm` returns `503` cleanly and the app operates via **Live Demo**, **ListenBrainz (`lb:<user>`)**, and **Local File Imports**.
- Outside `localhost`, setting `LASTFM_API_KEY` without `APP_ACCESS_PIN` fails closed (`403`).

## Core Architecture

- **Normalized IndexedDB + Columnar `TypedArray` Worker:** Deduplicated `tracks` dictionary + numeric `plays` (`Uint32Array`/`Uint8Array` views) avoid per-row string duplication and allow `<15 ms` canonical dictionary remapping and sub-100 ms OLAP aggregations across 100k+ plays.
- **Non-Destructive Dual-Layer Canonical Engine:** Unifies split editions (e.g. `My Sweet Lord (2014 Remaster)` + `My Sweet Lord - 2014 Remaster` -> `My Sweet Lord`) while preserving raw strings for 1-click toggling back to `Exact Raw 1:1`, Unicode NFC CJK/Polish handling, `<=45s` duplicate flagging, and pre-2005 untimestamped (`uts=0`) isolation.
- **Unified IANA Timezone Filtering & 7 Lean Exporters:** Single consistent date filter across KPI headers, period Bento cards, Listening Clock, paginated Explorer, and exports (`CSV` with UTF-8 BOM + UTC/IANA timestamps, `TSV`, `JSON`, `NDJSON`, `ListenBrainz JSONL`, `Apache Parquet`, and `.scrobble-backup.json.gz`).

## Scripts

- `pnpm dev` — local dev server bound strictly to `127.0.0.1`
- `pnpm typecheck` — strict `tsc --noEmit`
- `pnpm lint` — ESLint check
- `pnpm test` — Vitest unit & OLAP benchmark suite
- `pnpm build` — Next.js production build
- `pnpm test:e2e` — Playwright Chromium E2E test against built server
