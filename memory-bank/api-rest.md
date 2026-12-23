# REST API

Base: `/api/v1`. Interactive docs (Scalar): `/docs`. OpenAPI 3.1 spec:
`/api/v1/openapi.json`. Health: `GET /health` → `{"ok":true}` (public).

All business logic lives in `packages/core` services; handlers in
`apps/server/src/app.ts` validate with Zod, authenticate, enforce key
scope/permission via `assertKeyAccess()`, then call a service.

## Auth

- **Session cookie** (web login): `POST /api/v1/auth/login`
  `{username, password}` → `session` cookie (HttpOnly, SameSite=Lax,
  `Secure` in production, 7 days). `POST /api/v1/auth/logout`,
  `GET /api/v1/auth/me`.
- **API keys**: `Authorization: Bearer td_…`. Create/list/revoke in
  **Settings** or `POST/GET/DELETE /api/v1/api-keys` (admin session only).
  Keys are SHA-256-hashed at rest and shown once.
- Login is rate-limited (10 failures / username / 5 min → locked out).
  API-key requests are rate-limited (300/min, bucketed by key hash).
  Request bodies are capped at 5 MB.

### Scopes and permissions

| `permission` | `scopeType` | Effect |
|---|---|---|
| `read` | — | Reads only; every write is 403 (REST and MCP). |
| `write` | — | Writes within scope. |
| — | `all` | Whole database. |
| — | `projects` | Only project ids in `scopeIds`; lists are filtered. |
| — | `apps` | Only app ids in `scopeIds`; a multi-app task is in scope only if **all** its apps are. |

Scoped keys cannot read `GET /api/v1/export` or `GET /api/v1/inbox`.
`POST /api/v1/import` and `GET /api/v1/admin/backup` require an admin
session. `POST /api/v1/api-keys` rejects scoped keys with empty `scopeIds`.

## Errors

`{ "error": { "code": "…", "message": "…" } }` with HTTP status:
401 unauthenticated, 403 read-only / out-of-scope, 404 not found,
400 validation / bad request (schema failures: `code: "VALIDATION"`,
`message` lists `path: problem` pairs, `details` holds the zod issues), 409 conflict, 413 body too large, 429 rate
limited. Unknown `/api/*` paths return JSON 404 (never the SPA shell).

## Endpoints

### Auth

| Method | Path | Notes |
|---|---|---|
| POST | `/auth/login` | Public. Sets session cookie. |
| POST | `/auth/logout` | Invalidates the session. |
| GET | `/auth/me` | Current principal (never the session token or key hash). |
| POST | `/auth/change-password` | Admin only. `{currentPassword, newPassword}` (min 8). Signs out other sessions, keeps the current one. |

### Hierarchy

| Method | Path | Notes |
|---|---|---|
| GET/POST | `/projects` | List is scope-filtered for keys. |
| GET/PATCH/DELETE | `/projects/{projectId}` | id or slug. |
| GET/POST | `/projects/{projectId}/apps` | Apps-scoped keys see only their apps. |
| GET | `/apps/{appId}` | id or (unique) slug. |
| GET | `/projects/{projectSlug}/apps/{appSlug}` | Project-scoped resolution (slugs repeat across projects). |
| PATCH/DELETE | `/apps/{appId}` | |
| GET/POST | `/apps/{appId}/versions` | |
| PATCH | `/versions/{id}` | |
| GET | `/versions/{id}/matrix` | Latest result per task per target for a version. |
| GET/POST | `/apps/{appId}/targets` | |
| GET/PATCH/DELETE | `/targets/{targetId}` | id only. |

### Builds, runs, results

| Method | Path | Notes |
|---|---|---|
| GET | `/targets/{targetId}/builds` | |
| POST | `/builds` | `{target, version, buildNumber, channel?, appVersion?, appVersionId?, notes?, startRun?}` |
| POST | `/projects/{projectSlug}/apps/{appSlug}/targets/{platform}/builds` | Path-based variant; `target` omitted. |
| GET | `/targets/{targetId}/checklist` | Primary flow: every applicable task with latest result on the latest build + progress. |
| POST | `/targets/{targetId}/results` | Mark one task; auto-creates an open run (and placeholder build if needed). |
| POST | `/builds/{buildId}/runs` | `{filter?, tag?}` → snapshots applicable tasks. |
| GET | `/runs/{runId}` | Run + results + build. |
| PATCH | `/runs/{runId}` | Complete the run. |
| POST | `/runs/{runId}/pull-new-tasks` | Add newly-applicable tasks to an open run. |
| POST | `/runs/{runId}/results` | `{task, status, note?}`. Note is only overwritten when supplied. |
| POST | `/runs/{runId}/results/{taskId}/undo` | `{updatedAt}` from the mark being undone. Restores status, note, tester and date from before the last status change. `409` if the result changed since, there is nothing to undo, or the run is completed. |
| GET | `/builds/compare?a=&b=` | Same-target build comparison; regressions/improvements highlighted. |

### Tasks

| Method | Path | Notes |
|---|---|---|
| GET | `/tasks` | Query: `project, app, target, status, priority, type, tag, source, q, archived, limit, cursor`. Archived hidden unless requested. |
| POST | `/tasks` | Duplicate title in project → 200 with `duplicate: true` instead of creating. |
| POST | `/tasks/bulk` | Up to 100; transactional; duplicates returned separately. |
| GET/PATCH/DELETE | `/tasks/{id}` | PATCH is free-form but type- and enum-validated in the service (400 on bad input). All PATCH routes change only the fields sent. |
| POST/GET | `/tasks/{id}/comments` | |
| GET | `/tasks/{id}/activity` | |

### Summaries, tree, data

| Method | Path | Notes |
|---|---|---|
| GET | `/projects/{id}/summary` | Apps/targets, recent failures + activity **for that project only**. |
| GET | `/apps/{id}/summary` | |
| GET | `/tree` | Full project → app → target tree with latest build + failing count (scope-filtered). |
| GET | `/inbox?since=` | Agent-created tasks (non-user/CI sources). Closed to scoped keys. |
| GET | `/export` | Whole DB as JSON (key hashes stripped). Closed to scoped keys. |
| POST | `/import` | Admin only. Re-inserts hierarchy + tasks + builds/runs/results/comments, preserving ids, skipping existing. |
| GET | `/api-keys` | Admin only. |
| POST | `/api-keys` | Admin only. `{name, scopeType, scopeIds, permission}`. |
| DELETE | `/api-keys/{id}` | Admin only. Revokes. |
| GET | `/admin/backup` | Admin only. Returns a SQLite backup. The server-side copy (next to the DB, or temp for `:memory:`) is always deleted after reading. |

Result statuses: `todo | in_progress | passed | failed | blocked | skipped`.
