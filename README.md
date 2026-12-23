# TestDeck 🧪

**A self-hosted checklist for manual testing, built for developers who ship
to many platforms and work with AI coding agents.**

You build an app for Android, iOS, the web and a couple of TV platforms.
Before every release someone has to check that playback still works, that
login survives a restart, that the new feature behaves on each device.
That list usually lives in a spreadsheet, gets out of date, and nobody
remembers which build was tested on which platform.

TestDeck replaces the spreadsheet:

- Every **platform** gets a simple **checklist** of things to test. Tick each
  item **Pass**, **Fail**, **Blocked** or **Skip**, optionally with a note.
- Results are recorded against the **build** you're testing, so you can see
  what changed between build 46 and build 47, and which tests regressed.
- **AI agents and CI** use the same data over a **REST API** or an **MCP
  server**: an agent that implements a feature adds the test tasks for it,
  and your CI pipeline registers each new build and starts a test run.

It's a single Node.js server with a SQLite database: no cloud account, no
external services, your data stays on your machine.

---

## Contents

- [Features](#features)
- [How it works](#how-it-works)
- [Quick start](#quick-start)
- [Run with Docker](#run-with-docker)
- [Configuration](#configuration)
- [Using TestDeck](#using-testdeck)
- [For AI agents (MCP)](#for-ai-agents-mcp)
- [For CI and scripts (REST API)](#for-ci-and-scripts-rest-api)
- [API keys and permissions](#api-keys-and-permissions)
- [Security](#security)
- [Development](#development)
- [Project structure](#project-structure)
- [Tech stack](#tech-stack)

---

## Features

**Testing**
- Platform checklists grouped by feature area, with progress bars and
  All / Remaining / Passed / Failed filters
- Tasks with ordered steps, an expected result, priority, type (smoke,
  regression, manual, exploratory, UI, performance), tags and file references
- Shared tasks that apply to several apps, or tasks restricted to specific
  platforms (e.g. "Picture-in-picture" only on Android and iOS)
- A keyboard-driven test-run screen: `J`/`K` move, `Enter` expand,
  `P` pass, `F` fail, `B` blocked, `S` skip, `U` undo, `C` comment.
  Marking a task moves on to the next untested one
- Build comparison that highlights regressions (passed → failed) and fixes
- Version matrix: every task × every platform for a release
- Comments and a full activity history on every task

**Automation**
- REST API with an OpenAPI 3.1 spec and interactive docs at `/docs`
- MCP server (HTTP and stdio) with 12 tools, 3 resources and a prompt for
  generating test tasks
- Duplicate guard: similar task titles are detected before a new task is
  created, so agents don't flood the list
- Agent inbox: review everything agents created, archive or delete in bulk
- API keys limited to read-only and/or specific projects or apps

**Operations**
- One process, one SQLite file, migrations applied automatically on start
- JSON export / import and one-click database backup
- Dark and light themes, works on mobile
- Docker image included

---

## How it works

### The model

```
Project            e.g. "My Streaming App"
 └─ App            a codebase: "Flutter", "Tizen", "Web"
     └─ Platform   where it runs: "Flutter — Android", "Flutter — iOS"
         └─ Build  version + build number + channel, e.g. v2.3.0 (47) beta
             └─ Test run   a snapshot of the tasks that apply to this build
                 └─ Result  one task: passed / failed / blocked / skipped
```

- A **project** is the product. It can have several **apps** when you
  maintain separate codebases (a Flutter app plus native TV apps, say).
- Each app has one or more **platforms** (called *targets* in the API).
- **Test tasks** belong to a project and to one or more of its apps. By
  default a task applies to every platform of its apps; you can restrict it
  to specific platforms.
- A **build** is what you actually test. Results are always tied to a build,
  so a new build starts out untested and the old results remain as history.

### The everyday flow

1. Open a platform's checklist. It shows every task that applies to that
   platform, with its status **on the latest build**.
2. Expand a task to read its steps and expected result, then mark it.
   TestDeck records the result against the latest build. If there's no build
   yet, it creates a placeholder "manual" build so you can start right away.
3. When CI registers a new build, the checklist starts fresh for it. Open
   **Compare** to see what changed from the previous build.

### Where tasks come from

- **You** add them in the UI (on an app page or directly on a checklist).
- **AI coding agents** add them over MCP after implementing or changing a
  feature: they look for similar tasks first, then create concrete tasks
  with steps, expected results and the affected platforms.
- **Scripts and CI** add them over REST.

Everything an agent creates is labelled with the API key's name and appears
in the **Agent inbox** for review.

### How a task's status is worked out

- On a platform, a task's status is its most recent real result on that
  platform's **latest build**, across all test runs of that build.
  Placeholders created when a run starts never hide a real result.
- Across platforms (task lists, filters), problems come first: if any
  platform has it **failed**, the task shows as failed, then **blocked**,
  then **todo**. A task counts as *open* until every platform that needs it
  has been tested, so passing on Android doesn't hide that iOS is untested.
- Archived platforms are ignored.

---

## Quick start

**Requirements:** Node.js 24 LTS or newer (`.nvmrc` is included) and npm.

```bash
git clone <your-fork-url> testdeck
cd testdeck
npm install
npm run seed        # optional: three demo projects with ~62 tasks and 9 builds
npm run dev         # API on :3000, web UI on :5173 with hot reload
```

Open the URL Vite prints (normally <http://localhost:5173>; it moves to the
next free port if 5173 is taken) and sign in with `admin` / `change-me`.
**Change that password straight away** in **Settings → Change password**.

To run the production build instead:

```bash
npm run build
npm start           # everything on http://localhost:3000
```

The database is created at `.data/testdeck.db` on first start.

> better-sqlite3 ships prebuilt binaries for Windows, macOS and Linux
> (x64 and arm64), so no compiler is needed. Its optional compile script is
> denied in `package.json`. If esbuild fails to run after install, use
> `npm install-scripts approve esbuild`.

---

## Run with Docker

```bash
echo 'ADMIN_PASSWORD=pick-a-strong-password' > .env
docker compose up --build
```

Then open <http://localhost:3000>.

- Compose **refuses to start** without `ADMIN_PASSWORD` in `.env`.
- The database lives in the named volume `testdeck-data` (`/app/.data`).
- The container runs as the non-root `node` user.
- On every start the container runs the seed script, which adds the demo
  projects only when the database has no projects. Delete them in the UI if
  you don't want them.

---

## Configuration

All settings are environment variables. Copy `.env.example` to start.

| Variable | Default | Purpose |
|---|---|---|
| `ADMIN_USERNAME` | `admin` | Admin login name |
| `ADMIN_PASSWORD` | `change-me` | Admin password. A password set in **Settings** is stored hashed in the database and overrides this. |
| `DATABASE_PATH` | `.data/testdeck.db` | SQLite file (`:memory:` for a throwaway instance) |
| `PORT` | `3000` | Server port |
| `NODE_ENV` | — | `production` marks the session cookie `Secure` (HTTPS only) |
| `COOKIE_SECURE` | `1` in production | Set to `0` to serve production over plain HTTP |
| `TESTDECK_API_KEY` | — | API key for the stdio MCP server (required there) |
| `TESTDECK_DB` | `DATABASE_PATH` | Database for the stdio MCP server |
| `TESTDECK_API_URL` | `http://localhost:3000` | API server the web dev server proxies to (development only) |
| `FORCE_SEED` | — | `1` makes `npm run seed` **delete the database** and reseed it |

> ⚠️ `FORCE_SEED=1` deletes `DATABASE_PATH` before seeding. Download a
> backup first if the database holds anything you want to keep.

---

## Using TestDeck

| Screen | What it's for |
|---|---|
| **All projects** | Project cards with app/platform counts and failures. Create, edit or delete projects. |
| **Project** | Its apps with per-platform progress, recent failures, tasks shared between apps. |
| **App** | Platform cards, the full task list (list or board view), filters, add tasks. |
| **Platform checklist** | The main screen: mark tasks, say what went wrong on a failure, undo a mis-tap, add tasks, register builds, compare builds. |
| **Test run** | Keyboard-driven screen for working through a run quickly. |
| **Compare** | Two builds of the same platform side by side; regressions first. |
| **Version matrix** | Every task × every platform for one app version. |
| **Agent inbox** | Tasks created by agents and CI, for review. |
| **Settings** | Change password, API keys, export / import JSON, database backup. |

The sidebar shows the whole tree with each platform's latest build and a
red badge for failing tasks.

---

## For AI agents (MCP)

TestDeck speaks the [Model Context Protocol](https://modelcontextprotocol.io),
so coding agents (Claude Code, opencode, and any MCP client) can read and
write test data directly.

**HTTP** (the server must be running):

```bash
claude mcp add --transport http testdeck http://localhost:3000/mcp \
  --header "Authorization: Bearer td_YOUR_API_KEY"
```

**stdio** (no server needed; opens the database directly):

```bash
claude mcp add testdeck --env TESTDECK_API_KEY=td_... \
  --env TESTDECK_DB=/path/to/testdeck/.data/testdeck.db \
  -- npm --prefix /path/to/testdeck run mcp:stdio
```

| Tool | Purpose |
|---|---|
| `list_projects` | Projects → apps → platforms, latest builds, failing counts |
| `get_summary` | Roll-ups and failing tasks for a project or app |
| `list_tasks` | Search and filter tasks |
| `find_similar_tasks` | **Duplicate guard** — call before adding tasks |
| `create_test_task` / `create_test_tasks_bulk` | Add one task / up to 100 |
| `update_task` | Edit a task, or move it between apps and platforms |
| `add_comment` | Comment on a task, result, run or build |
| `register_build` | Register a build, optionally starting a run |
| `start_test_run` / `get_run_status` / `record_result` | Work with runs |

Resources: `testdeck://projects`, `testdeck://apps/{appId}/open-tasks`,
`testdeck://targets/{targetId}/latest-run`. Prompt: `generate_test_tasks`.

**[AGENTS.md](./AGENTS.md)** has configs for other clients, the full REST
workflow, and ready-to-paste rules for your agent, such as: *after changing
a feature, check for similar tasks, then add test tasks covering the change,
its edge cases and regression risks — and never record results you didn't
actually run.*

---

## For CI and scripts (REST API)

Base URL `http://localhost:3000/api/v1`. Interactive docs at `/docs`, the
OpenAPI 3.1 spec at `/api/v1/openapi.json`. Authenticate with
`Authorization: Bearer <api-key>`.

**Register a build from CI and start a smoke run:**

```bash
curl -X POST "$TESTDECK_URL/api/v1/builds" \
  -H "Authorization: Bearer $TESTDECK_API_KEY" -H 'Content-Type: application/json' \
  -d '{"target":"<platform-id>","version":"2.3.0","buildNumber":"47","channel":"beta","startRun":"smoke"}'
```

Or address the platform by project slug, app slug and platform name, with no
ids to look up:

```bash
curl -X POST "$TESTDECK_URL/api/v1/projects/my-app/apps/flutter/targets/Android/builds" \
  -H "Authorization: Bearer $TESTDECK_API_KEY" -H 'Content-Type: application/json' \
  -d '{"version":"2.3.0","buildNumber":"47","channel":"beta","startRun":"all"}'
```

**Other common calls:**

```bash
AUTH="Authorization: Bearer $TESTDECK_API_KEY"
curl -H "$AUTH" "$TESTDECK_URL/api/v1/tree"                                # discover ids
curl -H "$AUTH" "$TESTDECK_URL/api/v1/tasks?project=my-app&q=playback"     # search tasks
curl -H "$AUTH" "$TESTDECK_URL/api/v1/targets/<platform-id>/checklist"     # what's been tested
curl -H "$AUTH" "$TESTDECK_URL/api/v1/builds/compare?a=<build1>&b=<build2>"
curl -X POST -H "$AUTH" -H 'Content-Type: application/json' \
  "$TESTDECK_URL/api/v1/tasks" \
  -d '{"project":"my-app","apps":["<app-id>"],"title":"Login survives restart","steps":["Log in","Kill the app","Reopen"],"expected":"Still logged in","tags":["auth"]}'
```

Errors always look like `{ "error": { "code": "…", "message": "…" } }`,
with the HTTP status: `400` invalid input (`code: "VALIDATION"`), `401` not
signed in, `403` read-only or out-of-scope key, `404` not found,
`409` conflict, `429` rate limited.

---

## API keys and permissions

Create keys in **Settings**. A key is shown **once**; only its hash is stored.
Revoke it any time.

| Setting | Options |
|---|---|
| Permission | `read` (every write is refused) or `write` |
| Scope | `all` (the whole database), `projects` (chosen projects) or `apps` (chosen apps) |

- Scoped keys only see their projects or apps; everything else returns `403`,
  and lists are filtered. A task shared between apps is visible to an
  app-scoped key only if the key covers **all** of the task's apps.
- The same rules apply over REST and MCP.
- Export, the agent inbox, import, backups and key management need an
  unscoped key or the admin login (see [AGENTS.md](./AGENTS.md)).
- Each key's name is recorded as the author of everything it creates.

---

## Security

TestDeck is designed for a single admin on a trusted network or behind a
reverse proxy with HTTPS.

- Passwords are hashed with bcrypt; sessions and API keys are random tokens
  stored only as SHA-256 hashes. Sessions last 7 days; the cookie is
  `HttpOnly`, `SameSite=Lax`, and `Secure` in production.
- Login is locked for 5 minutes after 10 wrong passwords; API keys are
  limited to 300 requests a minute; request bodies are capped at 5 MB.
- Security headers (`X-Frame-Options`, `nosniff`, Referrer-Policy, and a
  Content-Security-Policy on the app) are set on responses; `/docs` loads
  the Scalar viewer from a CDN. All SQL is parameterised; markdown is escaped before rendering.
- **Before exposing it to a network:** change the admin password, run it
  behind HTTPS, and keep `NODE_ENV=production`. The server listens on all
  interfaces, and the default password is printed as a warning on start.
- Rate limits are kept in memory, so run a single instance.
- There are no user accounts beyond the one admin, and no 2FA.

Found a vulnerability? Please email **admin@techmobile.co.il** rather
than opening a public issue.

---

## Development

```bash
npm run dev          # API + web with hot reload (web only; restart the API after server changes)
npm test             # Vitest, in-memory SQLite
npm run typecheck    # all three workspaces
npm run build        # core → server → web
```

Things worth knowing:

- **All business logic lives in `packages/core`.** The REST routes and MCP
  tools only validate input, check auth and call a core service. Add
  behaviour there, not in a route.
- The server imports `@testdeck/core` from its compiled `dist`, so after
  editing core run `npm run build -w @testdeck/core` and restart the server.
  Tests import the source directly and need no rebuild.
- Migrations are hand-written SQL in `packages/core/src/db/migrations`,
  applied in filename order on start. Keep `schema.ts` in step with them.
- `memory-bank/` holds detailed design notes: the data model, every
  endpoint, every function, decisions taken and known trade-offs.

---

## Project structure

```
apps/
  server/         Hono REST API, MCP (HTTP + stdio), auth, static file serving
  web/            React single-page app
packages/
  core/           Business logic, database schema and migrations, Zod schemas, seed data
memory-bank/      Design notes and decision log
AGENTS.md         Integration guide for agents and CI
Dockerfile, docker-compose.yml
```

---

## Tech stack

- **Runtime:** Node.js 24 LTS, npm workspaces, TypeScript (strict)
- **Server:** Hono, `@hono/zod-openapi` (zod 4), Scalar API docs,
  `@modelcontextprotocol/sdk`
- **Data:** SQLite via better-sqlite3 (WAL, FTS5 full-text search) and Drizzle ORM
- **Web:** React 18, Vite, Tailwind CSS, TanStack Query, React Router
- **Tests:** Vitest

---

## License

[MIT](./LICENSE) © 2026 Tamer Mansour, [techmobile.co.il](https://techmobile.co.il)
