# Overview

## Purpose

TestDeck is a self-hosted web app to track manual testing for the apps a
developer builds. Instead of spreadsheets, each platform gets a simple
checklist of things to test; the tester ticks items off as
pass / fail / blocked / skip. AI agents and CI add tasks and register builds
through the same data the UI uses, and can read results back.

## Domain model

```
Project            (e.g. Nimbus Player)
 └─ App            (a codebase: Flutter, Tizen, webOS, Web…)
     └─ Target     (a platform: Flutter — Android, Flutter — iOS, …)
         └─ Build  (version + build number + channel, e.g. v2.3.0 (47))
             └─ Test run  (snapshot of applicable tasks for one build)
                 └─ Result (one task, one status, one tester, one note)
```

- A **task** belongs to a project and one or more apps (shared if >1 app);
  it may be restricted to specific targets (e.g. PiP only Android + iOS).
- Slugs are unique only **within** a project (two projects can both have a
  `flutter` app), so app URLs and lookups are project-scoped.
- The main UI flow is the **platform checklist**
  (`GET /api/v1/targets/{id}/checklist`): marking an item records a result
  against the latest build, auto-creating an open run (and a placeholder
  "manual" build if none exists) behind the scenes.

## Architecture

```
apps/web        React + Vite + Tailwind + TanStack Query (SPA)
apps/server     Hono + @hono/zod-openapi REST API, MCP HTTP, static serving
packages/core   All business logic (services), Drizzle schema, Zod schemas,
                seed data, DB migrations
```

- `packages/core` services are the single source of truth. `apps/server`
  handlers only validate input (Zod), authenticate, enforce key scopes,
  and call a service. The MCP server does the same via `makeGuard`.
- `apps/server` imports `@testdeck/core` from its compiled `dist` — rebuild
  core after editing it before restarting the dev server.
- Single Docker image serves the built web app from the API server.

## Stack

Node 24 LTS · npm workspaces · TypeScript 5.9 strict · Hono 4 + `@hono/zod-openapi` 1.6 +
zod 4 · `@hono/node-server` 2 · Drizzle ORM 0.45 + better-sqlite3 13 (WAL,
FTS5) · React 18 + Vite 8 + Tailwind 3 + TanStack Query + React Router 7 ·
`@modelcontextprotocol/sdk` · bcryptjs · Vitest 5.

The server and web apps depend on `@testdeck/core` pinned to `0.1.0` (not
`*`): a public npm package has the same name, and the pin makes an install
outside the workspace fail instead of fetching it. Bump both pins when the
core version changes.

## Key flows

1. **Human testing**: open a platform checklist, expand a task to see
   steps/expected result, mark Pass/Fail/Blocked/Skip, optionally add a note.
2. **Agent adds tasks**: discover ids via `list_projects` / `GET /tree`,
   `find_similar_tasks` (duplicate guard), then `create_test_tasks_bulk`.
3. **CI registers a build**: `POST /api/v1/builds` (or `register_build`)
   with `startRun` to snapshot a run immediately.
4. **Results read back**: `GET /api/v1/targets/{id}/checklist`,
   `GET /api/v1/runs/{id}`, MCP `get_run_status`, summaries, `/inbox`.
5. **Admin**: change password, manage API keys, export/import JSON,
   download a DB backup (Settings page).

See [api-rest.md](./api-rest.md) and [mcp.md](./mcp.md) for the contracts.
