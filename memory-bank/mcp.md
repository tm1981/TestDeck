# MCP integration

Agents and CI connect over MCP (Streamable HTTP or stdio). The MCP server
(`apps/server/src/mcp.ts`) calls the same `packages/core` services as the
REST API and enforces the same key scope/permission rules via `makeGuard()`
— read-only keys cannot write, scoped keys only see/act on their scope.

## Transports

- **HTTP**: `http://localhost:3000/mcp`, `Authorization: Bearer <api-key>`
  (required). Rate-limited like REST. Configs for opencode, Claude Code
  and generic MCP clients are in [AGENTS.md](../AGENTS.md).
- **stdio**: `npm run mcp:stdio` (`apps/server/src/mcp-stdio.ts`).
  Requires `TESTDECK_API_KEY`; DB from `TESTDECK_DB` (fallback
  `DATABASE_PATH`, then `.data/testdeck.db`). Exits if the key is missing,
  invalid, or revoked.

## Tools (12)

| Tool | Purpose |
|---|---|
| `list_projects()` | Project → app → target tree, latest builds, failing counts (scope-filtered). |
| `get_summary(project?, app?)` | Rollups + failing tasks. |
| `list_tasks(project?, app?, target?, status?, tag?, q?, limit?)` | Filtered task search (scope-filtered). |
| `find_similar_tasks(project, text)` | **Call before adding tasks** — duplicate guard. |
| `create_test_task(...)` | One task; `apps` required, optional `targets` restriction. |
| `create_test_tasks_bulk(project, tasks[])` | Up to 100; duplicates returned separately. |
| `update_task(id, fields)` | Edit / convert app-specific ↔ shared; new apps/targets are scope-checked. |
| `add_comment(taskId, text, entityType?)` | Comment on a task/result/run/build (must exist). |
| `register_build(target, version, buildNumber, channel?, startRun?, notes?)` | CI build registration. |
| `start_test_run(build, filter?, tag?)` | Snapshot applicable tasks into a run. |
| `get_run_status(run)` | Run + results + status counts. |
| `record_result(run, task, status, note?)` | Record a result; title fallback is restricted to the run's target. |

## Resources

- `testdeck://projects` — scope-filtered project tree.
- `testdeck://apps/{appId}/open-tasks` — open tasks for an app (up to 200), filtered to the key’s scope: an apps-scoped key never sees a task shared with an app outside its scope.
- `testdeck://targets/{targetId}/latest-run` — latest run for a target.

## Prompt

- `generate_test_tasks(change, files?, project?)` — instructs the agent to
  call `find_similar_tasks` first, write concrete steps/expected results,
  then `create_test_tasks_bulk`. Never record results not actually run.

## Agent workflow (ready-to-paste rules live in AGENTS.md)

1. Discover ids via `list_projects` — never guess.
2. `find_similar_tasks` for each candidate title.
3. `create_test_tasks_bulk` covering the change, edge cases and regression
   risks; tag with the feature area; add changed files as `refs`.
4. If a build was produced, `register_build` (with `startRun` when asked).
