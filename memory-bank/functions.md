# Functions & methods inventory

Every function/method in the codebase with a short description. Grouped by
file. Private helpers are marked *(internal)*; exported-but-unused helpers
are marked *(unused)*. Schemas, table definitions and routes are listed in
[api-rest.md](./api-rest.md) / [mcp.md](./mcp.md) / [frontend.md](./frontend.md)
and summarised here where they are functions.

## `packages/core/src/db/client.ts`

- `newId(prefix?)` — Generates a text id: `<prefix>_<base36 time><random>`.
- `migrationsDir()` — Locates the SQL migrations folder (dist or src layout).
- `runMigrations(sqlite)` — Applies unapplied `.sql` migrations in order, tracking `_migrations`.
- `openDb(path)` — Opens/creates a SQLite DB, enables WAL + foreign keys, runs migrations, returns `{ sqlite, db }`.
- `openMemoryDb()` — Same, on an in-memory DB (used by tests).

## `packages/core/src/db/schema.ts`

Drizzle table definitions: `projects`, `apps`, `appVersions`, `targets`,
`builds`, `tasks`, `taskApps`, `taskTargets`, `testRuns`, `results`,
`comments`, `activityLog`, `apiKeys`, `adminCredentials`, `sessions`.
Plus the `PLATFORMS` constant. See [data-model.md](./data-model.md).

## `packages/core/src/utils.ts`

- `AppError` (class) — Error carrying `code`, HTTP `status`, optional `details`.
- `notFound(what?)` — Builds a 404 `AppError`.
- `conflict(msg)` — Builds a 409 `AppError`.
- `forbidden(msg?)` — Builds a 403 `AppError`.
- `slugify(name)` — Lowercase kebab-case slug from a name.
- `uniqueSlug(base, taken)` — Appends `-2`, `-3`, … until the slug is free.
- `titleSimilarity(a, b)` — Jaccard-on-tokens blended with bigram Dice score (0..1) for duplicate detection.
- `ftsQuery(q)` — Builds a quoted `OR` FTS5 query, dropping empty tokens.
- `userActor(name?)` — Convenience actor `{ type: "user", name }`.
- `Actor` (type) — `{ type: "user" | "agent" | "ci", name, keyId? }`.

## `packages/core/src/schemas.ts`

Zod schemas (all exported): enum schemas `PlatformSchema`, `ChannelSchema`,
`PrioritySchema`, `TaskTypeSchema`, `ResultStatusSchema`,
`VersionStatusSchema`, `RunFilterSchema`, `ScopeTypeSchema`,
`PermissionSchema`; `slugSchema`; request schemas `CreateProjectSchema`,
`UpdateProjectSchema`, `CreateAppSchema`, `UpdateAppSchema`,
`CreateVersionSchema`, `UpdateVersionSchema`, `CreateTargetSchema`,
`UpdateTargetSchema`, `CreateBuildSchema`, `BuildInputSchema`,
`TaskInputSchema`, `CreateTaskSchema`, `UpdateTaskSchema`,
`BulkTaskSchema`, `CreateRunSchema`, `CompleteRunSchema`,
`RecordResultSchema`, `PullNewTasksSchema`, `CommentSchema`,
`CreateApiKeySchema`, `LoginSchema`, `ChangePasswordSchema`,
`PaginationSchema`, `TaskFiltersSchema`, `ErrorResponseSchema`.
`note` in `RecordResultSchema` is optional (omitted = keep existing note).

- `updateSchema(create)` *(internal)* — Builds an update schema from a create
  schema: every field optional, `.default()`s stripped (zod 4's `.partial()`
  would keep them and a PATCH would reset unmentioned fields). Used for
  `UpdateProjectSchema`, `UpdateAppSchema`, `UpdateVersionSchema`,
  `UpdateTargetSchema`, `UpdateTaskSchema`.
- `TaskFiltersSchema.archived` accepts `true/false/1/0` and converts to a boolean.

## `packages/core/src/services/common.ts`

- `nowMs()` — `Date.now()` shortcut.
- `recordActivity(ctx, entityType, entityId, action, details?)` — Appends an audit-log row.
- `resolveProject(ctx, ref)` — Finds a project by id or slug.
- `resolveApp(ctx, ref, projectId?)` — Finds an app by id or slug. With `projectId`, only an app of that project; without, a slug must be globally unique.
- `resolveTarget(ctx, ref)` — Finds a target by id, or by platform name only if unique.
- `resolveTask(ctx, ref)` *(unused)* — Finds a task by id.
- `resolveBuild(ctx, ref)` *(unused)* — Finds a build by id.
- `resolveRun(ctx, ref)` *(unused)* — Finds a run by id.
- `appIdsOfTask(ctx, taskId)` — App ids linked to a task.
- `targetIdsOfTask(ctx, taskId)` — Target restriction ids for a task.
- `appsOfProject(ctx, projectId)` — All apps in a project.
- `targetsOfApp(ctx, appId)` — All targets of an app.
- `targetsOfApps(ctx, appIds)` — All targets across several apps.
- `taskAppliesToTarget(ctx, taskId, targetId)` — App membership + target restriction check.
- `latestNonTodoResultsForBuild(ctx, buildId)` — Most recent non-"todo" result per task across all runs of a build (shared status source of truth).
- `latestRunForBuild(ctx, buildId)` *(unused)* — Most recent run for a build (raw row).
- `latestBuildForTarget(ctx, targetId)` *(unused)* — Most recent build, camelCased.
- `toCamelBuild(row)` — Converts a raw SQLite build row (`build_number`, …) to camelCase.

## `packages/core/src/services/hierarchy.ts`

- `listProjects(ctx)` — All projects.
- `getProject(ctx, ref)` — One project by id/slug, or 404.
- `createProject(ctx, input)` — Creates a project, auto-generating a unique slug.
- `updateGuarded(run, what)` *(internal)* — Converts SQLite unique-constraint failures into 409 conflicts.
- `updateProject(ctx, ref, patch)` — Updates a project (slug rename guarded).
- `deleteProject(ctx, ref)` — Deletes a project (FK cascade removes descendants).
- `listApps(ctx, projectRef?)` — Apps of a project, or all apps.
- `getApp(ctx, ref, projectRef?)` — One app by id/slug (project-scoped when given).
- `createApp(ctx, projectRef, input)` — Creates an app in a project.
- `updateApp(ctx, ref, patch)` — Updates an app.
- `deleteApp(ctx, ref)` — Deletes an app (cascade).
- `listVersions(ctx, appRef)` — App versions of an app.
- `createVersion(ctx, appRef, input)` — Creates a version, 409 on duplicate name.
- `getVersion(ctx, ref)` — One version by id.
- `updateVersion(ctx, ref, patch)` — Updates a version.
- `listTargets(ctx, appRef?)` — Targets of an app, or all targets.
- `getTarget(ctx, ref)` — One target **by id only**.
- `createTarget(ctx, appRef, input)` — Creates a target, 409 on duplicate platform.
- `updateTarget(ctx, ref, patch)` — Updates a target.
- `deleteTarget(ctx, ref)` — Deletes a target (cascade).
- `projectTree(ctx)` — Nested projects → apps → targets with latest build + failing count (merged latest non-"todo" result per task, latest build).
- `latestBuildRow(ctx, targetId)` *(internal)* — Latest build row, camelCased.
- `failingCountForTarget(ctx, targetId)` *(internal)* — Merged failed count for the latest build (via `latestNonTodoResultsForBuild`, archived and no-longer-applicable tasks excluded).

## `packages/core/src/services/tasks.ts`

- `getAppLocal(ctx, id)` *(internal, exported for re-export)* — App row by id.
- `hydrateTask(ctx, row)` — Task row + `appIds`, `targetIds`, `shared`, `latestStatus`.
- `listTasksRaw(ctx, projectId?)` — Unfiltered task rows, newest first.
- `validateTaskScope(ctx, projectId, appRefs, targetRefs?)` — Resolves apps/targets, rejects cross-project or cross-app targets.
- `findDuplicate(ctx, projectId, title, threshold=0.72, visibleAppIds?)` — Best similar open task, or null. With `visibleAppIds`, only tasks whose apps are all in the list are considered (scoped keys never see another app's task).
- `createTask(ctx, input, opts?)` — Validates scope first, then duplicate guard (returns existing instead of creating); inserts task + links. `allowDuplicate` bypasses the guard; `visibleAppIds` restricts the duplicate guard to the caller's scope.
- `bulkCreateTasks(ctx, projectRef, tasksInput, opts?)` — Transactional bulk create (≤100), duplicates returned separately; `visibleAppIds` forwarded to `createTask`.
- `getTask(ctx, ref)` — Hydrated task by id, or 404.
- `updateTask(ctx, ref, patch)` — Validates every field's type and the enums (400 on bad input); edits fields, re-links apps/targets transactionally; apps-only changes preserve the target restriction.
- `deleteTask(ctx, ref)` — Deletes a task.
- `applicableTasksForTarget(ctx, targetId, filter?)` — Non-archived tasks applicable to a target, optionally filtered by type/tag.
- `searchTasksFts(ctx, q, projectId?)` — FTS5 search returning task ids (empty on malformed query).
- `listTasksFiltered(ctx, filters)` — Full task query: project/app/target/status/priority/type/tag/source/q, archived hidden by default, limit/cursor pagination. `scopeProjects`/`scopeApps` (from the caller's key) are applied **before** pagination. With no target, a `todo` status filter uses `taskIsOpen`, and `failed`/`blocked`/`in_progress` match that status on any platform.
- `latestBuildIdForTarget(ctx, targetId)` *(internal)* — Id of a target's newest build.
- `targetsOfTask(ctx, taskId)` *(internal)* — Targets a task applies to (its apps' targets, narrowed by any restriction), archived included.
- `perTargetStatuses(ctx, taskId)` *(internal)* — Status per applicable target from that target's latest build only (no build / no real result = `"todo"`).
- `taskIsOpen(ctx, taskId)` — Open if any applicable platform is `"todo"` or `"in_progress"` (passing on one platform must not close the task). Archived targets are ignored; a task with only archived targets is not open.
- `latestStatusForTask(ctx, taskId, targetRef?)` — With a target, that target's latest build; without, problem-first aggregation over `perTargetStatuses` (`failed`, `blocked`, `todo`, `in_progress`, else most recent `passed`/`skipped`; archived targets skipped). Never reads older builds.
- `tasksForApp(ctx, appRef)` — Tasks linked to an app.
- Re-exports: `appsOfProject`, `targetsOfApp`, `targetsOfApps`, `conflict`, `getAppLocal`.

## `packages/core/src/services/BuildsRuns.ts`

- `listBuilds(ctx, targetRef)` — Builds for a target, newest first (camelCased).
- `resolveTargetByPath(ctx, projectRef, appRef, platform)` — Resolves a target from project slug + app slug + platform/display name/id.
- `createBuild(ctx, input, pathTarget?)` — Creates a build (version must belong to the target's app); optionally starts a run atomically with it.
- `getBuild(ctx, ref)` — Build by id, or 404.
- `startRun(ctx, buildRef, opts?)` — Snapshots applicable tasks into a new open run (transactional).
- `getRun(ctx, ref)` — Run with build and enriched results (task details), in the order they were added, so marking never moves a task.
- `completeRun(ctx, ref)` — Marks a run completed (409 if already).
- `pullNewTasks(ctx, ref, opts?)` — Adds newly applicable tasks to an open run.
- `recordResult(ctx, runRef, input)` — Records/updates a result; validates status; title fallback restricted to the run's target; note preserved unless supplied. Recording `"todo"` sets `explicitTodo` (deliberate reset); run seeding leaves it false.
- `rememberForUndo(ctx, before)` *(internal)* — Saves a result's state to `result_undo` before its status changes (a note-only save doesn't touch it).
- `undoResult(ctx, runId, taskId, {updatedAt})` — Restores that state exactly; refuses if the result changed since `updatedAt`, or the run is completed.
- `latestNonTodoResultsForBuild(ctx, buildId)` *(in `common.ts`)* — Single source of truth for a task's status on a build: most recent real result per task across all runs (all/smoke/regression/tag), newest `updated_at` first. Checklist, sidebar, summaries, progress and compare all read from here; automatic "todo" placeholders never mask a real result, but a deliberate "todo" (`results.explicit_todo`, set by `recordResult`, migration `0003`) counts as a real reset.
- `latestRunForBuildFilter(ctx, buildId, filterType="all")` *(internal)* — Newest run of a build with that filter.
- `startChecklistRun(ctx, buildId)` *(internal)* — Starts an "all" run for checklist marking and carries the build's merged results into its seeded placeholders.
- `targetChecklist(ctx, targetRef)` — Every applicable task with its merged result on the latest build, plus progress counts; marking writes into the latest "all" run.
- `recordTargetResult(ctx, targetRef, input)` — Checklist marking; auto-creates an open run (and placeholder build if needed), carrying over merged results.
- `buildProgress(ctx, buildId)` — Merged progress across all runs of a build (denominator: distinct snapshotted tasks, archived excluded).

## `packages/core/src/services/summaries.ts`

- `targetLatest(ctx, targetId)` *(internal)* — Latest build, its merged progress, failing count, and merged latest status per task.
- `projectSummary(ctx, projectRef)` — Project + apps/targets, recent failures (non-archived) and activity restricted to the project.
- `appSummary(ctx, appRef, projectRef?)` — App, targets, versions rollup, task count, failing tasks; `projectRef` disambiguates a repeated app slug.
- `appVersionMatrix(ctx, versionRef)` — Task × target latest statuses for one version.
- `compareBuilds(ctx, aRef, bRef)` — Same-target build diff from merged per-build statuses (not latest run only): changed tasks, regressions (passed→failed), improvements.
- `agentInbox(ctx, since?)` — Non-user/CI, non-archived tasks, newest first.

## `packages/core/src/services/misc.ts`

- `addComment(ctx, entityType, entityId, body)` — Verifies the entity exists, then adds a comment.
- `listComments(ctx, entityType, entityId)` — Comments for an entity, oldest first.
- `listActivity(ctx, entityType?, entityId?, limit?)` — Activity log, newest first.
- `hashKey(key)` — SHA-256 hex of a raw API key.
- `createApiKey(ctx, input)` — Mints a `td_…` key; rejects invalid scope/permission and scoped keys with no `scopeIds`; returns the key once, never the hash.
- `listApiKeys(ctx)` — All keys (hashes stripped), newest first.
- `revokeApiKey(ctx, ref)` — Marks a key revoked.
- `touchApiKey(ctx, id)` *(unused)* — Updates `last_used_at`.
- `validateApiKey(ctx, raw)` — Looks up a key by hash; null if missing/revoked.
- `keyCanAccess(key, entity)` *(unused outside tests)* — Scope predicate for project/app entities.
- `entityForApp(ctx, appId)` *(unused)* — `{ projectId, appId }` for an app.
- `entityForProject(ctx, projectId)` *(unused)* — `{ projectId }`.
- `exportJson(ctx)` — Whole DB as JSON (key hashes stripped).
- `importJson(ctx, data)` — Re-inserts allowlisted tables (hierarchy → tasks → builds → runs → results → comments) preserving ids; existence is pre-checked so duplicates are `skipped` ("already exists") while FK/unique failures are reported in `errors`/`skipped` with the real reason. Returns `{ imported, errors, skipped }`.
- `backupToFile(ctx, dest)` — SQLite online backup to a file path.

## `packages/core/src/seed.ts`

- `mkTask(project, apps, title, opts?)` *(internal)* — Creates a seed task with defaults.
- `targetId(appSlug, platform, project)` *(internal)* — Resolves a seeded target id.
- `fillRun(runId, decide)` *(internal)* — Marks results in a run by title predicate.
- Top-level seeding routine — creates the fictional demo projects Nimbus Player, Pocket Recipes, Garden Log, ~62 tasks and 9 builds; skips if projects already exist (`FORCE_SEED=1` to reseed).

## `apps/server/src/auth.ts`

- `createAuthState(db, sqlite)` — Builds auth state: admin username, bcrypt hash (stored `admin_credentials` hash wins over `ADMIN_PASSWORD`), secure-cookie flag, rate-limit and login-attempt maps. Warns on the default password.
- `changePassword(state, currentPassword, newPassword, keepToken?)` — Verifies current password, stores a new hash, drops all other sessions, re-creates the caller's session.
- `tokenBucketKey(raw)` — Rate-limit bucket key: hashed token prefix.
- `checkRateLimit(state, key, limit=300, windowMs=60000)` — Fixed-window limiter with opportunistic pruning.
- `login(state, username, password)` — Non-admin usernames are rejected after a dummy bcrypt check and never tracked. Locks out after 10 failures/5 min (attempts are counted before the hash check, so parallel guesses count too); creates a session, returns the raw token.
- `logout(state, token?)` — Deletes the session for a token.
- `principalFromCookie(state, cookieHeader)` — Resolves a session cookie to a user principal.
- `principalFromKey(state, raw)` — Resolves an API key (hash lookup) to a key principal; updates `last_used_at`.
- `parseCookies(header)` — Tolerant cookie-header parser.
- `sessionCookie(state, token)` / `clearCookie(state)` — Set/clear cookie headers.
- `assertKeyAccess(principal, opts)` — Core scope/permission gate: sessions bypass; read-only keys denied writes; ids/slugs resolved before comparison; multi-app tasks require **all** apps in scope. Options: `projectId`, `appId`, `appIds`, `targetId`, `buildId`, `taskId`, `runId`, `versionId`.
- `keyIsScoped(principal)` — True for non-`all` API-key principals.

## `apps/server/src/app.ts`

- `createTestDeckApp()` — Builds the whole Hono app (`OpenAPIHono` with a `defaultHook` that turns Zod failures into 400 `{ error: { code: "VALIDATION", message, details } }`; JSON bodies marked `required`): security headers, body limit (5 MB), `needAuth` middleware, all REST routes, `/docs`, `/mcp`, static SPA serving with JSON 404 for unknown `/api/*` paths.
  - `ok(c, data, status?)` *(internal)* — JSON response helper.
  - `scopedProjects` / `scopedTree` / `scopedTasks` *(internal)* — Filter list responses to a key's scope.
- `defaultDbPath()` is in `index.ts` (see below).

## `apps/server/src/mcp.ts`

- `makeGuard(ctx, keyRow?)` *(internal)* — MCP scope/permission enforcement: `requireWrite`, `check`, entity resolvers (`projectIdOf`, `entityOfApp`, `entityOfTarget`, `entityOfBuild`, `entityOfRun`, `entityOfTask`), `filterTree`, `filterTasks`.
- `defaultApp(ctx, project?, keyScopeApps?)` *(internal)* — Single app of a project, or the key's single scoped app.
- `createMcpServer(ctx, opts?)` — Registers 12 tools, 3 resources, 1 prompt (see [mcp.md](./mcp.md)). `update_task.fields` is `z.record(z.string(), z.unknown())` (zod 4 needs both key and value types).

## `apps/server/src/mcp-stdio.ts`

Top-level stdio entry point: requires `TESTDECK_API_KEY`, opens the DB
(`TESTDECK_DB` → `DATABASE_PATH` → `.data/testdeck.db`), validates the key,
serves the MCP server over stdio.

## `apps/server/src/index.ts`

- `defaultDbPath()` *(internal)* — Repo-root `.data/testdeck.db` regardless of cwd (or `DATABASE_PATH`).
- Entrypoint: creates the app, serves on `PORT` (default 3000), friendly `EADDRINUSE` error.

## `apps/web/src/api.ts`

- `client` — Typed Hono RPC client (`hc<AppType>`) — currently unused by pages.
- `api<T>(path, init?)` — Fetch wrapper: JSON, credentials, error extraction.
- `get<T>(path)`, `post<T>(path, body?)`, `patch<T>(path, body?)`, `del(path)` — HTTP verb helpers.

## `apps/web/src/main.tsx`

- `Shell({children})` — App layout: header (theme, Settings, Logout), Sidebar, auth check via `/auth/me`.
- Root render: QueryClient + BrowserRouter + route table (see [frontend.md](./frontend.md)).

## `apps/web/src/markdown.tsx`

- `Markdown({text})` — Minimal safe markdown renderer (escapes HTML first; headings, bold, italic, code, lists, http(s) links only).
  - `esc`, `inline`, `flush` *(internal helpers)* — Escaping, inline formatting, list grouping.

## `apps/web/src/pages/*`

- `Dashboard()` — Project grid with `ProjectCard` (local): Edit/Delete (two-step confirm); `?newProject=1` opens the create form.
- `ProjectPage()` — Project header (Edit/Delete), app cards with target progress, recent failures, shared-task matrix.
- `AppPage()` — Platform cards, task list/board, filters, inline new task.
- `TargetPage()` — Platform checklist: `MarkControl` *(internal)*, filters, grouped tasks, expandable details, note handling, collapsible builds + `RegisterBuildForm` *(internal)*.
- `RunPage()` — Keyboard-driven run screen; marking moves on to the next untested task, `U` undoes and goes back to it. `isUntested` *(internal)*.
- `ComparePage()` — From/To selects over every build, limited to one platform; regression/improvement summary.
- `VersionMatrix()` — Task × target status table for a version.
- `Inbox()` — Agent-created tasks with bulk archive/delete.
- `Settings()` — Change password, API-key creation with scope pickers, export/import JSON, backup download.
- `Login()` — Admin sign-in form.

## `apps/web/src/components/*`

- `Icon`, `StatusMark`, `StatusBar`, `Priority`, `statusLabel()`, `shortPlatform()` — `ui.tsx`, shared visuals.
- `useMarking(url, onSaved)`, `MarkBar({marking})` — `marking.tsx`: saves results, asks for a note after Fail, offers Undo. Used by `TargetPage` and `RunPage`.

- `Sidebar({open, onClose})` — Tree navigation, inbox count, “+ New”, Esc to close.
- `TaskDrawer({taskId, onClose})` — Task detail/edit/comments/activity/delete (with confirmation); resets per task.
- `ProjectForm({initial?, onCancel, onSaved?})` — Create/edit project form; `slugPreview` *(internal)*.
- `NewAppForm({projectSlug, projectId?})` — Add-app form.
- `NewPlatformForm({appId, appName})` — Add-platform form.
- `IconPicker({value, onChange, color?})` — Searchable categorized icon grid.
- `projectIcons.ts` — `PROJECT_ICONS`: 147 `[emoji, name, category, keywords]` entries.
