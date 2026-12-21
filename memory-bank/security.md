# Security

## Identity

- **Single admin account** (username/password from env, changeable in the
  UI). Passwords are bcrypt-hashed (cost 10). A password changed in
  Settings is stored in `admin_credentials` and takes precedence over
  `ADMIN_PASSWORD`. Changing it signs out all other sessions.
- **Admin sessions**: 256-bit random tokens, stored only as SHA-256
  hashes, 7-day expiry. Cookie is `HttpOnly`, `SameSite=Lax`, `Secure`
  in production.
- **API keys** (`td_…`, 192-bit random): stored only as SHA-256 hashes,
  shown once at creation, instantly revocable. `last_used_at` is updated
  on each use.

## Scope and permission model

Enforced identically on REST (`assertKeyAccess`) and MCP (`makeGuard`):

- `read` keys: every write is 403.
- `all` scope: whole database.
- `projects` scope: only listed project ids; list endpoints are filtered.
- `apps` scope: only listed app ids; a multi-app task is in scope only if
  **every** app is. Ids and slugs are both resolved to ids before
  comparison, so slugs cannot bypass scope.
- Scoped keys cannot read `GET /export` or `GET /inbox`.
- `POST /import`, `GET /admin/backup`, API-key management and password
  change require an admin session.
- Scoped keys with empty `scopeIds` are rejected at creation.

## Abuse controls

- Login lockout: 10 failures in 5 minutes for the admin username. Other
  usernames can never log in, so they are not tracked (keeps the map
  bounded) but still run a bcrypt check (no timing hint).
- API-key requests: 300/min per key (bucketed by key hash).
- `/mcp`: same key rate limit.
- Request bodies capped at 5 MB.
- Security headers: `nosniff`, `X-Frame-Options: DENY`, Referrer-Policy,
  Permissions-Policy, CSP on the app (exempt: `/docs`, which loads Scalar
  from a CDN by design).

## Input safety

- All SQL is parameterized; the only dynamic SQL is `importJson`'s
  hardcoded table/column allowlist with bound parameters.
- FTS5 queries are built by quoting each token (`ftsQuery`).
- Task title search is FTS5-based with a substring fallback.
- Markdown rendering escapes HTML before formatting; link URLs are
  restricted to `http(s)` and quote-escaped.
- React escapes all other user content by default.
- Enum/field validation happens in Zod schemas and, for free-form task
  updates, in `updateTask` (bad values return 400, not a DB 500). Schema
  failures return `{ error: { code: "VALIDATION" } }`, never zod's raw shape.

## Dependencies

- `npm audit` reports 0 findings (2026-12-21), production and dev.
- `@testdeck/core` is pinned to `0.1.0` because a public npm package uses
  the same name; installing outside the workspace fails instead of
  pulling it. All four package.json files are `"private": true`.

## Deployment notes

- `docker-compose.yml` refuses to start without `ADMIN_PASSWORD` in `.env`;
  the runtime image runs as the non-root `node` user.
- Local dev still defaults to `admin` / `change-me` unless set — change it
  in Settings before exposing the server. The server warns on startup if
  the default is in use.
- Rate limiting is in-memory: single-instance only.
- No per-user roles or 2FA by design (single-admin self-hosted tool).
