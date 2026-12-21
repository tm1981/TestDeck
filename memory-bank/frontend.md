# Frontend

React 18 + Vite 8 + Tailwind 3 + TanStack Query + React Router 7. Entry:
`apps/web/src/main.tsx`. API helpers: `apps/web/src/api.ts`
(`get`/`post`/`patch`/`del`, plus `client` typed `hc` client and
`STATUS_ICON` / `STATUS_COLOR` / `PRIORITY_COLOR` maps). All requests send
the session cookie (`credentials: "include"`); errors surface as
`Error(message)` from the API error body.

Dev server: `apps/web/vite.config.ts` proxies `/api`, `/mcp`, `/docs`,
`/health` to `TESTDECK_API_URL` (default `http://localhost:3000`) and answers
502 `SERVER_UNAVAILABLE` when that server is down.

## Shell

`Shell` (`main.tsx`) wraps every route except `/login`: sticky header
(theme toggle, Settings, Logout), `Sidebar`, main content area. It checks
`GET /api/v1/auth/me` and redirects to `/login` on error. Theme is a
`dark` class on `<html>`, persisted in `localStorage.theme`; dark is the
default (see the inline script in `apps/web/index.html`).

## Routes

| Path | Page | Purpose |
|---|---|---|
| `/` | `Dashboard` | Project cards + New/Edit project form. |
| `/projects/:slug` | `ProjectPage` | Apps, recent failures, shared-task matrix. |
| `/projects/:projectSlug/apps/:appSlug` | `AppPage` | Platform cards, task list/board, add task. |
| `/apps/:slug` | → `/` | Legacy redirect (slugs are not globally unique). |
| `/targets/:id` | `TargetPage` | **Primary screen**: platform checklist (Pass/Fail/Blocked/Skip). |
| `/runs/:runId` | `RunPage` | Keyboard-driven run screen (`J`/`K`/`Enter`/`P`/`F`/`B`/`S`/`C`). |
| `/compare/:buildId?` | `ComparePage` | Diff of two builds of one platform; linked from the platform page's Builds list. |
| `/versions/:id` | `VersionMatrix` | Task × target status grid for a version. |
| `/inbox` | `Inbox` | Agent-created tasks; bulk archive/delete. |
| `/settings` | `Settings` | Password, API keys (with scope pickers), export/import, backup. |
| `/login` | `Login` | Admin sign-in. |

## Pages and components

- `Dashboard` + local `ProjectCard` — project grid; `?newProject=1` opens
  the create form (also via Sidebar “+ New”). Edit/delete per card with
  two-step delete confirmation.
- `ProjectPage` — header with Edit/Delete, `NewAppForm`, app cards with
  per-target progress, recent failures, shared-task matrix.
- `AppPage` — platform cards, filters, list/board views, inline new task.
- `TargetPage` — checklist grouped by first tag, progress bar,
  All/Remaining/Passed/Failed filters, inline add-task, collapsible
  builds section with `RegisterBuildForm`. Marking sends `note` only when
  the tester typed one.
- `RunPage` — current-task card, keyboard navigation, remaining-only
  filter, complete-run action.
- `Settings` — change password; API-key creation with project/app scope
  pickers (Create disabled until a scope is picked); export/import JSON;
  DB backup download.
- `Sidebar` — tree navigation (projects → apps → targets with latest
  build + failing badge), inbox count, “+ New”. Hidden off-canvas on
  mobile; Esc closes.
- `TaskDrawer` — task detail, edit form, comments, activity, delete with
  confirmation. Resets state per task; invalidates checklist/run/inbox/
  summary/tree on save/delete.
- `ProjectForm` — create/edit project (name, description, `IconPicker`,
  colour). Slug shown as auto-generated preview on create, read-only on edit.
- `IconPicker` — searchable, categorized grid of 147 icons
  (`components/projectIcons.ts`: `[emoji, name, category, keywords]`).
- `NewAppForm` — name, tech, repo URL.
- `NewPlatformForm` — platform select, display name, distribution notes.
- `Markdown` — minimal safe renderer: escapes HTML first, then headings,
  bold, italic, code, lists, http(s) links only.

## Query keys

`["projects"]`, `["tree"]`, `["project-summary", slug]`,
`["app", projectSlug, appSlug]`, `["targets", appId]`,
`["versions", appId]`, `["tasks", …]`, `["checklist", targetId]`,
`["builds", targetId]`, `["run", runId]`, `["task", taskId]`,
`["task-comments", taskId]`, `["task-activity", taskId]`,
`["inbox"]`, `["inbox-count"]`, `["api-keys"]`, `["me"]`,
`["version-matrix", id]`, `["compare", a, b]`, `["builds-for-compare"]`.

## Design system

`apps/web/src/index.css` defines paired light/dark classes: `.card`,
`.card-hover`, `.input`, `.field`/`.field-label`, `.btn` / `.btn-primary`
/ `.btn-success` / `.btn-danger` / `.btn-ghost` / `.btn-quiet` /
`.btn-sm` / `.icon-btn`, `.badge` / `.badge-indigo` / `.badge-green` /
`.badge-red`, `.nav-link` / `.nav-link-active`, `.page-title`,
`.page-sub`, `.section-title`, `.muted`, `.row-hover`, `.progress-track`
/ `.progress-fill`, `.checkbox`. Prefer these over hardcoded zinc
utilities when adding UI.
