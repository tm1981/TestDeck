# Decisions log

Why the codebase looks the way it does. Newest first.

## 2026-12 — better-sqlite3 13

Upgraded 12 → 13 to drop the deprecated `prebuild-install`. 13 runs on
N-API with prebuilt binaries bundled in the package, and ships SQLite
3.54.1. Verified: all tests, and a copy of the live DB (integrity, FTS
search, task delete on the contentless FTS table, backup, checklist).
The compile script is denied in `allowScripts`. `@types/better-sqlite3` → 9.

## 2026-12 — Automated security review follow-up

- MCP `open-tasks` leaked tasks shared with out-of-scope apps to
  apps-scoped keys (regression from the 200-cap fix); now scoped in the query.
- `loginAttempts` grew with every username tried; only the admin username
  is tracked now.
- Backups are always deleted after reading (a cross-site GET could fill
  the disk).
- Not changed, left to the user: the default `change-me` password (start
  still warns) and the per-username lockout trade-off.

## 2026-12 — Node 24 LTS

`engines` was `>=20`, but vitest 5 needs ≥ 22.12. Standardised on Node 24
LTS: `engines >=24`, `.nvmrc`, Docker `node:24-bookworm-slim`,
`@types/node` 24. The Docker change is untested (no Docker on the dev
machine).

## 2026-12 — Dependency upgrades for `npm audit`

- Production: zod 3→4, `@hono/zod-openapi` 0.19→1.6, drizzle-orm
  0.38→0.45, react-router-dom 6→7, `@hono/node-server` 1→2.
  Dev: vite 5→8, vitest 2→5, `@vitejs/plugin-react` 4→6. vite is also a
  root devDependency so vitest and vite resolve together.
- **zod 4 regression caught**: `.partial()` keeps defaults, so a rename PATCH
  reset description/color/priority/etc. Fixed with `updateSchema()`; a test
  covers projects, apps, targets and versions.
- Vite proxy `onError` was never read; error handling moved to `configure`.
- drizzle-kit removed: unused (hand-written SQL migrations) and the only
  source of the remaining audit findings (an old bundled esbuild).
- `@testdeck/core` pinned to `0.1.0` instead of `*` rather than renamed: the
  workspace and Docker (`npm ci` on the lockfile) always link the local
  copy, so a pin is enough to stop a standalone install pulling the public
  package of the same name; a rename would touch 18 files.
- Backups originally were written only to `.data`; they now go next to the
  actual DB file so a custom `DATABASE_PATH` works.

## 2026 — Full re-audit fixes

Two parallel audits (backend/core, web) found ~35 issues; all fixed:

- **Scope leaks**: `projectSummary` returned every project's failures and
  activity; scoped task lists used `any` instead of `all` apps; apps-scoped
  keys were 403'd on REST creation endpoints MCP allowed; task updates
  could move tasks outside a key's scope.
- **Correctness**: `recordResult` resolved tasks by title globally;
  apps-only task updates wiped target restrictions; `getTarget` picked the
  first display-name/platform match; failing counts disagreed between
  tree/summary/checklist (now: latest run of latest build everywhere);
  `latestStatusForTask` fell through to another target's result.
- **Robustness**: bulk creation and run creation are transactional;
  duplicate renames return 409 instead of 500; import round-trips
  builds/runs/results/comments and counts only inserted rows; rate-limit
  buckets keyed by token hash with pruning; comments require existing
  entities; unknown `/api/*` returns JSON 404.
- **Web**: error states instead of endless “Loading…”, false empty states
  on query errors, TaskDrawer staleness, Inbox selection cleared too
  early, RunPage index/keyboard bugs, checklist note wiping, Sidebar
  “+ New” not re-opening on the same route, markdown `&` double-encoding.

## 2026 — Scoped API keys from the Settings UI

The Settings form offered “specific projects/apps” but always sent
`scopeIds: []`, minting keys that could access nothing. Fixed with real
project/app scope pickers in the UI and a backend rejection of scoped
keys with empty `scopeIds`.

## 2026 — Security check

- MCP originally enforced **no** scope/permission at all — read-only keys
  could write anywhere. `makeGuard()` mirrors REST `assertKeyAccess`.
- REST read endpoints had no scope checks (scoped keys could read the
  whole tree, tasks, summaries, and `/export`). Entity GETs now assert
  scope; lists are filtered; export/inbox closed to scoped keys;
  `/import` is admin-only.
- Login rate limiting added (10 failures / 5 min); security headers,
  5 MB body limit, `/mcp` rate limit; markdown link XSS fixed.
- Docker: non-root `node` user, `ADMIN_PASSWORD` required in compose.

## 2026 — FTS5 contentless migration

Deleting any task (and therefore any project/app with tasks) aborted with
`SQL logic error`: the FTS5 `'delete'` special command fails for content
and external-content tables on the bundled SQLite 3.53.x. `tasks_fts` is
now `content=''` (migration `0002_fts_contentless.sql`).

## 2026 — Platform checklist as the primary flow

The platform page used to be build/run management (“Compare”, “Start test
run” confused the user). It is now a simple checklist: Pass/Fail/Blocked/
Skip per task, builds collapsed at the bottom. Marking auto-creates a run
(and placeholder build if needed) behind the scenes. App pages lead with
platform cards.

## 2026 — Project-scoped app URLs

Two projects each had an app with slug `flutter`; app pages
addressed by slug alone highlighted both and fetched an ambiguous app.
URLs are now `/projects/:projectSlug/apps/:appSlug`, backed by a
project-scoped lookup endpoint, with app **ids** used thereafter.

## 2026 — UI design system and light mode

Hardcoded dark `bg-zinc-900` styles broke light mode. Central design
system in `apps/web/src/index.css` (`.card`, `.input`, `.btn-*`, `.badge`,
`.nav-link`, …) with paired light/dark variants.

## 2026 — Dev experience

- `npm run dev` uses `concurrently -k` so killing one process kills both.
- Server runs plain `tsx src/index.ts` (not `tsx watch`, which idled
  after a crash).
- Default DB resolves to the repo-root `.data/testdeck.db` regardless of
  workspace cwd.
- Admin password change persists a bcrypt hash in `admin_credentials`;
  the stored hash wins over `ADMIN_PASSWORD`; other sessions are signed
  out on change, the current one is kept.

## 2026-12 — Undo and the failure note

- Undo is done by the server from a saved copy (`result_undo`), not by
  recording the old status again: a new `todo` counts as a deliberate reset
  and a new date outranks other runs, so either could hide a real result.
- One step back only. The client sends the `updatedAt` it saw, so Undo never
  reverts someone else's newer result.
- Saving first and asking for the note afterwards keeps marking one tap.
- Run results used to be sorted by last change, so a marked task jumped to
  the end and the next key press could hit the wrong one. The order is now
  fixed, and the highlight moves to the next untested task by itself.

## 2026-12 — Visual cleanup and page caching

- Test status is the only loud colour; everything else is quiet. No new
  dependencies (icons are inline SVG paths in `components/ui.tsx`).
- The progress bar is split by result, so "100% tested" with failures
  never looks all green.
- HTML is served with `Cache-Control: no-cache` and hashed `/assets/*` as
  immutable. Before this, browsers kept showing the old UI after a deploy.

## 2026 — Foundations

- Monorepo: npm workspaces, TypeScript strict, Hono + `@hono/zod-openapi`,
  SQLite/Drizzle + better-sqlite3, React + Vite + Tailwind + TanStack
  Query, shared Zod schemas, MCP Streamable HTTP + stdio, Vitest,
  single Docker image.
- Business logic only in `packages/core` services; REST and MCP only
  validate/auth/call services.
- better-sqlite3 v12 (v11 has no Node 26 prebuild); native install
  scripts approved once under npm 11.
- No other major dependencies without asking.
- Docker image seeds via compiled `packages/core/dist/seed.js` (no tsx in
  the runtime image).
