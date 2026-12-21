# TestDeck — agent integration

Agents and CI use the TestDeck REST API or MCP server to add test tasks when
they implement/change features, register builds, and record results. All
business logic is shared; use whichever transport you prefer. The interactive
reference is `/docs` (Scalar); the machine-readable spec is
`/api/v1/openapi.json`.

## API keys: scopes and permissions

Create keys in **Settings** (web UI) or `POST /api/v1/api-keys` (admin session
only — API keys cannot create or revoke keys). The full key (`td_…`) is shown
once; only its hash is stored. Pass it as `Authorization: Bearer <key>`.

| `permission` | `scopeType` | Effect |
|---|---|---|
| `read` | — | Can read only; every write is `403`, on REST **and** MCP. |
| `write` | — | Can create/update/delete within scope. |
| — | `all` | Whole database (default for CI/agent keys). |
| — | `projects` | Only the project ids in `scopeIds`. List endpoints are filtered to them; anything else is `403`. |
| — | `apps` | Only the app ids in `scopeIds` (projects containing them appear in lists). A task spanning several apps is in scope only if **all** its apps are. |

Extra rules: `GET /api/v1/export` and `GET /api/v1/inbox` are closed to scoped
keys; `POST /api/v1/import` and DB backups require an admin login. Key
requests are rate-limited (300/min per key). The key's name is recorded as the
actor/source on everything it creates (visible in the Agent inbox).

## Ready-to-paste rules (add to your agent's rules file)

```
After implementing or changing a feature in this repo:
1. Discover first: list_projects (MCP) or GET /api/v1/tree — use real
   project/app/target ids, never guess them.
2. Call find_similar_tasks for each candidate test title (project: the
   matching TestDeck project) — do not create duplicates.
3. Call create_test_tasks_bulk with manual test tasks covering the change,
   its edge cases and regression risks. Each task: concrete ordered steps,
   an expected result, which apps/targets are affected (restrict targets
   where needed — e.g. PiP only Android+iOS, D-pad only TV targets),
   priority and type (smoke for critical paths, regression for risky areas).
4. Tag them with the feature area and add the changed files as refs.
5. If a build was produced, call register_build (with startRun when asked).
Never record results you did not actually run.
```

## opencode

Remote (HTTP, header auth) — `opencode.json`:

```json
{
  "mcp": {
    "testdeck": {
      "type": "remote",
      "url": "http://localhost:3000/mcp",
      "headers": { "Authorization": "Bearer td_YOUR_API_KEY" },
      "enabled": true
    }
  }
}
```

Local stdio variant:

```json
{
  "mcp": {
    "testdeck": {
      "type": "local",
      "command": ["npm", "--prefix", "/path/to/TestDeck", "run", "mcp:stdio"],
      "environment": {
        "TESTDECK_API_KEY": "td_YOUR_API_KEY",
        "TESTDECK_DB": "/path/to/TestDeck/.data/testdeck.db"
      },
      "enabled": true
    }
  }
}
```

## Claude Code

```bash
# HTTP
claude mcp add --transport http testdeck http://localhost:3000/mcp \
  --header "Authorization: Bearer td_YOUR_API_KEY"

# stdio
claude mcp add testdeck --env TESTDECK_API_KEY=td_... --env TESTDECK_DB=/path/to/TestDeck/.data/testdeck.db \
  -- npm --prefix /path/to/TestDeck run mcp:stdio
```

## Generic MCP client

HTTP (Streamable HTTP, Bearer header):

```json
{
  "mcpServers": {
    "testdeck": {
      "url": "http://localhost:3000/mcp",
      "headers": { "Authorization": "Bearer td_YOUR_API_KEY" }
    }
  }
}
```

stdio:

```json
{
  "mcpServers": {
    "testdeck": {
      "command": "npm",
      "args": ["--prefix", "/path/to/TestDeck", "run", "mcp:stdio"],
      "env": { "TESTDECK_API_KEY": "td_...", "TESTDECK_DB": "/path/to/TestDeck/.data/testdeck.db" }
    }
  }
}
```

stdio needs `TESTDECK_API_KEY` (required, exits without one) and uses
`TESTDECK_DB` (fallback `DATABASE_PATH`, then `.data/testdeck.db`).

## MCP tools (cheat sheet)

| Tool | Purpose |
|---|---|
| `list_projects()` | Projects → apps → targets, latest builds, failing counts (filtered to your key's scope) |
| `get_summary(project, app)` | Rollups + failing tasks |
| `list_tasks(project, app, target, status, tag, q, limit)` | Filtered task search |
| `find_similar_tasks(project, text)` | **Call before adding tasks** — duplicate guard |
| `create_test_task(...)` | One task (`apps` required, optional `targets` restriction) |
| `create_test_tasks_bulk(project, tasks[])` | Up to 100; duplicates returned separately |
| `update_task(id, fields)` | Edit / convert app-specific ↔ shared |
| `add_comment(taskId, text)` | Comment on a task |
| `register_build(target, version, buildNumber, channel, startRun)` | CI build registration |
| `start_test_run(build, filter)` | Snapshot applicable tasks |
| `get_run_status(run)` | Run + results + counts |
| `record_result(run, task, status, note)` | passed / failed / blocked / skipped / … |

Resources: `testdeck://projects` (tree), `testdeck://apps/{appId}/open-tasks`,
`testdeck://targets/{targetId}/latest-run`. Prompt: `generate_test_tasks`.

## REST workflow (curl)

```bash
export TESTDECK_URL=http://localhost:3000
export TESTDECK_API_KEY=td_...
AUTH="Authorization: Bearer $TESTDECK_API_KEY"

# 1. Discover ids/slugs (scoped keys only see their scope)
curl -s "$TESTDECK_URL/api/v1/tree" -H "$AUTH"

# 2. Hierarchy (slugs are generated from names if omitted)
curl -s -X POST "$TESTDECK_URL/api/v1/projects" -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"name":"My App","description":"…"}'
curl -s -X POST "$TESTDECK_URL/api/v1/projects/<project>/apps" -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"name":"Flutter","tech":"Flutter / Dart"}'
curl -s -X POST "$TESTDECK_URL/api/v1/apps/<appId>/targets" -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"platform":"Android","displayName":"My App — Android"}'
# Resolve an app by project + slug (slugs repeat across projects):
curl -s "$TESTDECK_URL/api/v1/projects/<projectSlug>/apps/<appSlug>" -H "$AUTH"

# 3. Add tasks (create returns 200 + duplicate:true instead of a duplicate;
#    bulk takes up to 100 under {"project": …, "tasks": […]})
curl -s -X POST "$TESTDECK_URL/api/v1/tasks" -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"project":"<project>","apps":["<appId>"],"title":"Verify new feature","steps":["Open app"],"expected":"Works","tags":["feature"],"type":"manual"}'

# 4. CI: register a build after a TestFlight/APK build, auto-start a smoke run
curl -s -X POST "$TESTDECK_URL/api/v1/builds" -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"target":"<target-id>","version":"2.3.0","buildNumber":"47","channel":"beta","startRun":"smoke"}'
# Path-based variant (project / app slugs + platform), no target id needed:
curl -s -X POST "$TESTDECK_URL/api/v1/projects/<project>/apps/<app>/targets/Android/builds" -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"version":"2.3.0","buildNumber":"47","channel":"beta","startRun":"all"}'

# 5. Runs & results (use the run id from the build response or a run start)
curl -s -X POST "$TESTDECK_URL/api/v1/builds/<id>/runs" -H "$AUTH" -H 'Content-Type: application/json' -d '{"filter":"all"}'
curl -s -X POST "$TESTDECK_URL/api/v1/runs/<id>/results" -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"task":"<taskId>","status":"passed"}'
curl -s "$TESTDECK_URL/api/v1/runs/<id>" -H "$AUTH"                         # results + counts
curl -s "$TESTDECK_URL/api/v1/builds/compare?a=<build45>&b=<build46>" -H "$AUTH"

# 6. Read what a human marked on a platform checklist (the main UI flow):
curl -s "$TESTDECK_URL/api/v1/targets/<targetId>/checklist" -H "$AUTH"
# Mark an item without managing builds/runs (creates them behind the scenes):
curl -s -X POST "$TESTDECK_URL/api/v1/targets/<targetId>/results" -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"task":"<taskId>","status":"passed"}'
```

Errors use `{ "error": { "code": "…", "message": "…" } }` with HTTP status
(`401` unauthenticated, `403` read-only/out-of-scope, `404` not found).
Request bodies are capped at 5 MB. Admin-only endpoints (session login):
`POST /api/v1/auth/change-password`, `GET|POST|DELETE /api/v1/api-keys`,
`POST /api/v1/import`, `GET /api/v1/admin/backup`, and unscoped
`GET /api/v1/export`.

Interactive docs: `/docs` · OpenAPI 3.1: `/api/v1/openapi.json`.
