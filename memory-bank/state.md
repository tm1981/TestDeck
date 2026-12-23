# Current state

Last updated 2026-12-21, after the review fixes and dependency upgrades.
Runtime: Node 24 LTS (`engines >=24`, `.nvmrc`, Docker `node:24`).
**88/88 tests pass, typecheck and build clean, `npm audit` 0 findings**
(`npm run build` refreshes all `dist` folders).
The dev server is expected to be running on port 3000 (web on the next
free port from 5173).

## Done

- Monorepo, core services, REST API + OpenAPI/Scalar, MCP HTTP + stdio,
  web UI, seed data, Docker files.
- Simple platform-checklist flow; project-scoped app URLs; add/edit/delete
  projects, apps, platforms; searchable icon picker.
- Admin password change in the UI; light/dark design system.
- Security hardening: MCP/REST scope + permission enforcement, login
  lockout, headers, body limits, markdown XSS fix, scoped-key pickers.
- FTS5 contentless fix (deleting projects/tasks with data works).
- Round-2 fixes: JSON import restores data (boolean 1/0 conversion, errors
  reported), Dashboard edit form remounts per project, checklist tracks
  the latest “all” run and carries marks over a completion, MCP
  apps-scoped keys work for project-level operations.
- `dist` ships SQL migrations (fresh production DBs work).
- Third-round fixes: one merged status source (`latestNonTodoResultsForBuild`)
  for checklist/sidebar/summary/progress so smoke/tag runs no longer erase
  failures; import pre-checks existence so FK failures report the real
  reason and Settings shows skip/error details; task-list scope filters run
  before pagination; duplicate guard is scope-aware so app-scoped keys
  never receive another app's task (REST, bulk, MCP); `get_summary` takes
  the project into account for repeated app slugs; archived failures leave
  "Recent failures" too.
- Fourth-round fixes (from the "ignore todo" rule): `latestStatusForTask`
  now reads only each target's latest build, so a new build correctly
  looks untested; deliberate `"todo"` resets are flagged `explicit_todo`
  (migration 0003) and count as real results while run-seeded placeholders
  don't; `compareBuilds` uses merged per-build statuses; sidebar/summary/
  progress drop tasks that no longer apply to the target.
- Fifth-round fix: a task is open (`taskIsOpen`) if any applicable platform
  is still `todo`/`in_progress`, so passing on one platform no longer
  hides it from the no-target `todo` filter or the MCP open-tasks
  resource.
- Sixth-round fixes: the no-target `latestStatusForTask` puts
  `failed`/`blocked` ahead of `todo`, and those filters match any platform,
  so an untested platform never hides a failure; archived targets no longer
  affect task status or openness; MCP open-tasks filters before its 200 cap.
- Marking: a failure asks what went wrong, and any mark can be undone
  exactly (`undoResult`, migration 0004, `components/marking.tsx`).
- Run page: tasks keep a fixed order, and marking moves the highlight to the
  next untested task.
- First-review leftovers fixed: login limit counts parallel guesses;
  `/auth/me` hides the token/key hash; task PATCH validates types;
  project-given app lookups never cross projects; `archived=false` works;
  project-scoped keys read latest-run; backups go next to the database;
  invalid input returns `{ error: { code: "VALIDATION", … } }`; compare page
  lists all builds; run shortcuts and task editor fixed.
- Dependencies upgraded for `npm audit --omit=dev` (now clean): zod 4,
  `@hono/zod-openapi` 1.6, drizzle-orm 0.45, react-router-dom 7,
  `@hono/node-server` 2. zod 4 keeps defaults inside `.partial()`, so update
  schemas use `updateSchema()` in schemas.ts (strips defaults) — never
  `.partial()` on a create schema. Dev tools upgraded too: vite 8, vitest 5,
  `@vitejs/plugin-react` 6. drizzle-kit was removed (no script used it;
  migrations are hand-written SQL in src/db/migrations), which cleared the
  last audit findings. The web dev proxy reads
  `TESTDECK_API_URL` (default http://localhost:3000).
- `@testdeck/core` pinned to `0.1.0` in server/web (a public npm package
  shares the name).
- Docs: `README.md`, `AGENTS.md` (agent integration, key scopes, REST
  workflow) verified against live endpoints.

## Version control

- Git repo on branch `main`, restarted 2026-12-21 as a single clean
  commit for publishing (no real app names, PLAN.md/TODO.md untracked).
  The earlier private history is kept in the bare repo
  `C:\dev\TestDeck-private-history.git` — never push that one.
- Public on GitHub: https://github.com/tm1981/TestDeck (`origin`, MIT).
  Everything pushed there is public: never commit real project data,
  `.env`, or database files.
- Ignored: `node_modules`, `dist`, `.data`, `*.db`, `.env`, `*.tsbuildinfo`.
  The live database is never committed.
- `.gitattributes` forces LF line endings (`* text=auto eol=lf`) because
  global `core.autocrlf=true` would otherwise check out CRLF, which breaks
  the Dockerfile and scripts in Linux containers.
- Commit memory-bank updates together with the code they describe.

## Open / user actions

1. **Change the admin password** — it is still `admin` / `change-me`
   (no stored hash in `.data/testdeck.db`). Settings → Change password.
2. **Verify Docker on a Docker host** — `docker compose up --build`
   (no Docker on the dev machine; the compose file requires
   `ADMIN_PASSWORD` in `.env`).
3. Optional: enable private vulnerability reporting and Dependabot alerts
   on GitHub (Settings → Security).
4. Optional major upgrades (no known vulnerabilities): React 19,
   Tailwind 4, Hono 5, TypeScript 7, bcryptjs 3.

## Known trade-offs (accepted)

- Single admin account, no per-user roles or 2FA; sessions last 7 days.
- Rate limiting is in-memory (single server instance only).
- `/docs` loads Scalar from the jsDelivr CDN (falls back to the raw
  OpenAPI JSON offline).
- DB backups are written next to the database file (OS temp for `:memory:`)
  and always deleted once read: the download is the backup.
- Login lockout is per username (10 failures / 5 min), so anyone who can
  reach the login page can lock the admin out for 5 minutes. Accepted for a
  single-admin tool; keying on client IP would be the fix if it matters.
- `/admin/backup` is a GET; with `SameSite=Lax` a cross-site link can
  trigger one, but can’t read it, and no file is left behind.
- `GET /api/v1/export` is unscoped-keys/admin only; scoped keys get 403.
- Settings-created keys now require picking a scope; the `all` scope is
  the default for general agent use.

## If you change something

- Edit core → `npm run build -w @testdeck/core` → restart server.
- Keep this memory bank in sync: update [functions.md](./functions.md)
  for new/renamed functions and [state.md](./state.md) for status.
