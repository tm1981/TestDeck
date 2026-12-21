# Development

## Run

```bash
npm install
npm run seed            # fictional demo: Nimbus Player, Pocket Recipes, Garden Log (~62 tasks, 9 builds)
npm run dev             # server :3000 + web on next free port from 5173
# or: npm run build && npm start   # production: node apps/server/dist/index.js
```

- Killing `npm run dev` kills both processes (`concurrently -k`).
- The server uses plain `tsx src/index.ts` (no watch) — restart the server
  after changing server code; the web app hot-reloads.
- **Core edits need a rebuild**: the server imports `@testdeck/core` from
  `dist`. Run `npm run build -w @testdeck/core` after editing core, then
  restart the server.
- Vite takes the next free port if 5173/5174 are busy — use the `Local:`
  URL it prints.

## Tests and checks

```bash
npx vitest run          # 83 tests (vitest 5), in-memory SQLite
npm run typecheck       # core + server + web
npm run build           # core (incl. migration copy) + server + web
```

Test files: `packages/core/src/core.test.ts`,
`apps/server/src/api.test.ts` (auth, scopes, MCP end-to-end, login
lockout, scoped-key rejection, delete-with-FTS regressions, validation
errors, partial PATCH keeping unmentioned fields, backups).
`vitest.config.ts` aliases `@testdeck/core` to its **source**, so tests
need no core rebuild (the running server does).

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `ADMIN_USERNAME` | `admin` | Admin login name |
| `ADMIN_PASSWORD` | `change-me` | Admin password (stored UI password wins) |
| `DATABASE_PATH` | repo-root `.data/testdeck.db` | SQLite file |
| `PORT` | `3000` | API server port |
| `NODE_ENV` | — | `production` enables `Secure` cookies |
| `COOKIE_SECURE` | `1` in production | Set to `0` to disable Secure cookies |
| `TESTDECK_API_KEY` | — | Required for `npm run mcp:stdio` |
| `TESTDECK_DB` | `DATABASE_PATH`, then `.data/testdeck.db` | DB path for stdio MCP |
| `FORCE_SEED` | — | `1` reseeds even if projects exist |
| `TESTDECK_API_URL` | `http://localhost:3000` | API server the Vite dev proxy forwards `/api`, `/mcp`, `/docs`, `/health` to |

## Docker

```bash
echo 'ADMIN_PASSWORD=pick-a-strong-password' > .env
docker compose up --build   # http://localhost:3000
```

One service, volume `testdeck-data` → `/app/.data`, non-root `node` user.
The image seeds via compiled `packages/core/dist/seed.js` on start (no-op
when projects exist). **Not verified on this machine** — no Docker here.

## Gotchas (learned the hard way)

- better-sqlite3 13 bundles prebuilt N-API binaries (win32/darwin/linux/
  linuxmusl, x64 + arm64) inside the package; no `prebuild-install`, no
  download. Its `node-gyp rebuild` install script is **denied** in
  `allowScripts` (it would compile from source and needs a C++ toolchain).
  Only an unsupported platform would need it approved.
- `npm install` under npm 11 needs install scripts approved once (`esbuild`). After the vite 8 upgrade npm warned that
  `esbuild` is not on its allow list; it works here, but on a fresh machine
  run `npm install-scripts approve esbuild` if esbuild fails.
- Node: the project targets **Node 24 LTS** — `engines` is `>=24`, `.nvmrc`
  says `24`, the Docker image is `node:24-bookworm-slim`, and `@types/node`
  is 24. (vitest 5 alone needs ≥ 22.12.) Dev machine runs Node 26.
- zod 4: `.partial()` keeps `.default()`s — see `updateSchema()` in
  `schemas.ts`. Validation messages use zod 4 wording ("Invalid input: …").
- If the Vite dev server can't reach the API, the proxy answers 502
  `SERVER_UNAVAILABLE` and logs a hint (handler attached via `configure`,
  since vite's proxy ignores `onError`).
- `@testdeck/core` is pinned to `0.1.0` in server/web — bump the pins with
  the core version.
- better-sqlite3 13 (SQLite 3.54.1). v11 had no Node 26 build; v12 used the
  deprecated `prebuild-install`.
- `tasks_fts` must stay **contentless** (see [data-model.md](./data-model.md)).
- Slugs repeat across projects — always resolve apps by project + slug.
- Raw SQLite build rows use snake_case; map them with `toCamelBuild()`.
- The `.data` DB is the live dev database — never delete it casually;
  backup first via Settings → Download DB backup.
