# TestDeck — Memory Bank (index)

Start here. This folder is the persistent memory of the project: what it is,
how it is built, every function in the codebase, and what is still open.
Keep it in sync when code changes — especially [functions.md](./functions.md)
and [state.md](./state.md).

## What TestDeck is

Self-hosted manual-testing tracker. Hierarchy: **Project → App (codebase) →
Platform/Target → checklist of test tasks**, marked pass / fail / blocked /
skip. Tasks can be added in the UI or by AI agents via REST or MCP; agents
can read results back the same way. Single admin user; agents use API keys.

## Topic index

| File | Covers |
|---|---|
| [overview.md](./overview.md) | Purpose, user model, architecture, monorepo layout, key flows, stack |
| [data-model.md](./data-model.md) | SQLite/Drizzle schema, tables, migrations, FTS5, ID/slug rules |
| [api-rest.md](./api-rest.md) | Every REST endpoint, auth, API-key scopes, errors, rate limits |
| [mcp.md](./mcp.md) | MCP HTTP + stdio, all tools/resources/prompt, scope enforcement |
| [frontend.md](./frontend.md) | Routes, pages, components, query keys, design system |
| [functions.md](./functions.md) | **Every function/method in the codebase, with a short description** |
| [security.md](./security.md) | Auth model, keys, scope rules, headers, known trade-offs |
| [development.md](./development.md) | Run/build/test/seed, env vars, ports, Docker, gotchas |
| [decisions.md](./decisions.md) | Decisions made and why (incl. bugs found and how they were fixed) |
| [state.md](./state.md) | Current state, what is done, what is left open |

## Quick facts

- Node 24 LTS (`engines >=24`, `.nvmrc`). npm workspaces monorepo,
  TypeScript strict. All business logic lives in
  `packages/core` services; REST and MCP only validate/auth/call services.
- Backend: Hono 4 + `@hono/zod-openapi` 1.6 (zod 4), SQLite/Drizzle ORM 0.45 +
  better-sqlite3 13. No drizzle-kit: migrations are hand-written SQL.
- Frontend: React 18 + Vite 8 + Tailwind 3 + TanStack Query + React Router 7.
- Default DB: repo-root `.data/testdeck.db` (auto-migrated on start).
- `npm run dev` runs server (`:3000`) + web (next free port from 5173).
- Tests: `npx vitest run` (vitest 5, in-memory SQLite, 83 tests).
  Typecheck: `npm run typecheck`. `npm audit` is clean (0 findings).

## Non-negotiable rules for agents working in this repo

1. Do not create duplicate test tasks — call `find_similar_tasks` first
   (see [mcp.md](./mcp.md) / [AGENTS.md](../AGENTS.md)).
2. After changing a feature, add manual test tasks via REST/MCP covering
   the change, edge cases and regression risks.
3. Never record results you did not actually run.
4. `packages/core` owns business logic — do not duplicate it in routes/tools.
5. When editing `packages/core`, rebuild it (`npm run build -w @testdeck/core`)
   before restarting the dev server: the server imports the compiled `dist`.
6. Never build an update schema with `.partial()` on a create schema — zod 4
   keeps the defaults and a PATCH would reset fields. Use `updateSchema()`
   in `packages/core/src/schemas.ts`.
