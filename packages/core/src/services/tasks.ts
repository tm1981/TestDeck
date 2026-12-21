import { and, eq } from "drizzle-orm";
import { newId } from "../db/client.js";
import * as t from "../db/schema.js";
import { AppError, conflict, ftsQuery, notFound, titleSimilarity } from "../utils.js";
import {
  appIdsOfTask, appsOfProject, latestNonTodoResultsForBuild, recordActivity, resolveApp, resolveProject,
  resolveTarget, targetIdsOfTask, targetsOfApp, targetsOfApps, type Ctx,
} from "./common.js";

function getAppLocal(ctx: Ctx, id: string) { return ctx.db.select().from(t.apps).where(eq(t.apps.id, id)).get(); }

export type TaskRow = typeof t.tasks.$inferSelect;
export type TaskWithScope = TaskRow & { appIds: string[]; targetIds: string[]; shared: boolean; latestStatus: string };

export function hydrateTask(ctx: Ctx, row: typeof t.tasks.$inferSelect): TaskWithScope {
  const appIds = appIdsOfTask(ctx, row.id);
  return { ...row, appIds, targetIds: targetIdsOfTask(ctx, row.id), shared: appIds.length > 1, latestStatus: latestStatusForTask(ctx, row.id) };
}
export function listTasksRaw(ctx: Ctx, projectId?: string) {
  const rows = projectId
    ? ctx.db.select().from(t.tasks).where(eq(t.tasks.projectId, projectId)).all()
    : ctx.db.select().from(t.tasks).all();
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

export function validateTaskScope(ctx: Ctx, projectId: string, appRefs: string[], targetRefs?: string[]) {
  const appIds: string[] = [];
  for (const ref of appRefs) {
    const a = resolveApp(ctx, ref, projectId);
    if (!a || a.projectId !== projectId) throw new AppError("BAD_SCOPE", `App '${ref}' is not in this project`, 400);
    if (!appIds.includes(a.id)) appIds.push(a.id);
  }
  if (appIds.length === 0) throw new AppError("BAD_SCOPE", "Task needs at least one app", 400);
  const targetIds: string[] = [];
  for (const ref of targetRefs ?? []) {
    const tg = resolveTarget(ctx, ref) ?? ctx.db.select().from(t.targets).where(eq(t.targets.id, ref)).get();
    if (!tg) throw new AppError("BAD_SCOPE", `Target '${ref}' not found`, 400);
    if (!appIds.includes(tg.appId)) throw new AppError("BAD_SCOPE", `Target '${tg.displayName}' belongs to an app not in the task scope`, 400);
    if (!targetIds.includes(tg.id)) targetIds.push(tg.id);
  }
  return { appIds, targetIds };
}

export function findDuplicate(ctx: Ctx, projectId: string, title: string, threshold = 0.72, visibleAppIds?: string[]): TaskWithScope | null {
  let best: TaskWithScope | null = null; let bestScore = threshold;
  for (const row of ctx.db.select().from(t.tasks).where(and(eq(t.tasks.projectId, projectId), eq(t.tasks.archived, false))).all()) {
    const score = titleSimilarity(row.title, title);
    if (score < bestScore) continue;
    const hydrated = hydrateTask(ctx, row);
    // Scoped callers must only ever see duplicates fully inside their
    // scope — returning another app's task would leak its description.
    if (visibleAppIds && (!hydrated.appIds.length || !hydrated.appIds.every((id) => visibleAppIds.includes(id)))) continue;
    bestScore = score; best = hydrated;
  }
  return best;
}

/** Create task. By default duplicate guard returns existing instead of creating. */
export function createTask(ctx: Ctx, input: {
  project: string; apps: string[]; targets?: string[]; title: string; description?: string;
  steps?: string[]; expected?: string; tags?: string[]; priority?: string; type?: string; refs?: string[];
  source?: string; checkDuplicate?: boolean;
}, opts: { allowDuplicate?: boolean; visibleAppIds?: string[] } = {}): { task: TaskWithScope; duplicate: boolean; suggestShared?: boolean } {
  const project = resolveProject(ctx, input.project); if (!project) throw notFound("Project");
  // Validate scope first: a duplicate hit must not mask invalid apps/targets.
  const { appIds, targetIds } = validateTaskScope(ctx, project.id, input.apps, input.targets);
  if (!opts.allowDuplicate && input.checkDuplicate !== false) {
    const dup = findDuplicate(ctx, project.id, input.title, 0.72, opts.visibleAppIds);
    if (dup) {
      const suggestShared = dup.appIds.length === 1 && dup.appIds.some((id) => !appIds.includes(id));
      return { task: dup, duplicate: true, suggestShared };
    }
  }
  const row = ctx.db.insert(t.tasks).values({
    id: newId("task"), projectId: project.id, title: input.title, description: input.description ?? "",
    steps: input.steps ?? [], expected: input.expected ?? "", tags: input.tags ?? [],
    priority: input.priority ?? "medium", type: input.type ?? "manual", source: input.source ?? (ctx.actor.type === "user" ? "user" : ctx.actor.name),
    refs: input.refs ?? [],
  }).returning().get();
  ctx.sqlite.transaction(() => {
    for (const appId of appIds) ctx.db.insert(t.taskApps).values({ taskId: row.id, appId }).run();
    for (const targetId of targetIds) ctx.db.insert(t.taskTargets).values({ taskId: row.id, targetId }).run();
  })();
  recordActivity(ctx, "task", row.id, "create", `${row.title} by ${ctx.actor.name}`);
  return { task: hydrateTask(ctx, row), duplicate: false };
}

export function bulkCreateTasks(ctx: Ctx, projectRef: string, tasksInput: Record<string, unknown>[], opts: { visibleAppIds?: string[] } = {}) {
  if (tasksInput.length > 100) throw new AppError("BULK_LIMIT", "Bulk create is limited to 100 tasks", 400);
  const created: TaskWithScope[] = []; const duplicates: { input: unknown; task: TaskWithScope; suggestShared?: boolean }[] = [];
  // All-or-nothing: a bad task late in the batch must not leave earlier ones created.
  ctx.sqlite.transaction(() => {
    for (const raw of tasksInput) {
      const input = raw as Parameters<typeof createTask>[1];
      const res = createTask(ctx, { ...input, project: projectRef, source: input.source }, opts);
      if (res.duplicate) duplicates.push({ input: raw, task: res.task, ...(res.suggestShared ? { suggestShared: true } : {}) });
      else created.push(res.task);
    }
  })();
  return { created, duplicates };
}

export function getTask(ctx: Ctx, ref: string) {
  const row = ctx.db.select().from(t.tasks).where(eq(t.tasks.id, ref)).get();
  if (!row) throw notFound("Task"); return hydrateTask(ctx, row);
}

const PRIORITIES = ["low", "medium", "high", "critical"];
const TASK_TYPES = ["manual", "regression", "smoke", "exploratory", "ui", "performance"];

export function updateTask(ctx: Ctx, ref: string, patch: Record<string, unknown>) {
  // REST PATCH / MCP update_task accept free-form fields, so validate enums
  // here instead of letting a bad value hit a DB check constraint (500).
  if ("priority" in patch && !PRIORITIES.includes(patch.priority as string)) throw new AppError("BAD_PRIORITY", `priority must be one of ${PRIORITIES.join("|")}`, 400);
  if ("type" in patch && !TASK_TYPES.includes(patch.type as string)) throw new AppError("BAD_TYPE", `type must be one of ${TASK_TYPES.join("|")}`, 400);
  if ("archived" in patch && typeof patch.archived !== "boolean") throw new AppError("BAD_ARCHIVED", "archived must be a boolean", 400);
  if ("title" in patch && (typeof patch.title !== "string" || !patch.title.trim())) throw new AppError("BAD_TITLE", "title must be a non-empty string", 400);
  for (const field of ["description", "expected", "source"]) {
    if (field in patch && typeof patch[field] !== "string") throw new AppError("BAD_FIELD", `${field} must be a string`, 400);
  }
  for (const field of ["steps", "tags", "refs", "apps", "targets"]) {
    const value = patch[field];
    if (field in patch && !(Array.isArray(value) && value.every((v) => typeof v === "string"))) throw new AppError("BAD_FIELD", `${field} must be an array of strings`, 400);
  }
  const existing = getTask(ctx, ref);
  const taskPatch: Record<string, unknown> = {};
  let newAppIds: string[] | null = null; let newTargetIds: string[] | null = null;
  if ("title" in patch) taskPatch.title = patch.title;
  if ("description" in patch) taskPatch.description = patch.description;
  if ("steps" in patch) taskPatch.steps = patch.steps;
  if ("expected" in patch) taskPatch.expected = patch.expected;
  if ("tags" in patch) taskPatch.tags = patch.tags;
  if ("priority" in patch) taskPatch.priority = patch.priority;
  if ("type" in patch) taskPatch.type = patch.type;
  if ("refs" in patch) taskPatch.refs = patch.refs;
  if ("archived" in patch) taskPatch.archived = patch.archived;
  if ("source" in patch) taskPatch.source = patch.source;
  if (Array.isArray(patch.apps)) {
    const v = validateTaskScope(ctx, existing.projectId, patch.apps as string[], Array.isArray(patch.targets) ? patch.targets as string[] : undefined);
    newAppIds = v.appIds;
    if (Array.isArray(patch.targets)) {
      newTargetIds = v.targetIds;
    } else {
      // Apps-only change: keep the existing target restriction, minus any
      // targets that no longer belong to one of the new apps.
      const newApps = new Set(newAppIds);
      newTargetIds = existing.targetIds.filter((tid) => {
        const tg = ctx.db.select().from(t.targets).where(eq(t.targets.id, tid)).get();
        return tg && newApps.has(tg.appId);
      });
    }
  } else if (Array.isArray(patch.targets)) {
    const v = validateTaskScope(ctx, existing.projectId, existing.appIds, patch.targets as string[]);
    newTargetIds = v.targetIds;
  }
  ctx.sqlite.transaction(() => {
    if (Object.keys(taskPatch).length) {
      ctx.db.update(t.tasks).set({ ...taskPatch, updatedAt: Date.now() }).where(eq(t.tasks.id, existing.id)).run();
    }
    if (newAppIds) {
      ctx.db.delete(t.taskApps).where(eq(t.taskApps.taskId, existing.id)).run();
      for (const id of newAppIds) ctx.db.insert(t.taskApps).values({ taskId: existing.id, appId: id }).run();
    }
    if (newTargetIds) {
      ctx.db.delete(t.taskTargets).where(eq(t.taskTargets.taskId, existing.id)).run();
      for (const id of newTargetIds) ctx.db.insert(t.taskTargets).values({ taskId: existing.id, targetId: id }).run();
    }
  })();
  recordActivity(ctx, "task", existing.id, "update", JSON.stringify(Object.keys(patch)));
  return getTask(ctx, existing.id);
}

export function deleteTask(ctx: Ctx, ref: string) {
  const task = getTask(ctx, ref);
  ctx.db.delete(t.tasks).where(eq(t.tasks.id, task.id)).run();
  recordActivity(ctx, "task", task.id, "delete", task.title);
  return { ok: true };
}

export function applicableTasksForTarget(ctx: Ctx, targetId: string, filter?: { type?: string; tag?: string }) {
  const target = ctx.db.select().from(t.targets).where(eq(t.targets.id, targetId)).get();
  if (!target) throw notFound("Target");
  const appRow = ctx.db.select().from(t.apps).where(eq(t.apps.id, target.appId)).get();
  if (!appRow) throw notFound("App");
  const rows = ctx.db.select().from(t.tasks).where(and(eq(t.tasks.projectId, appRow.projectId), eq(t.tasks.archived, false))).all();
  return rows.filter((row) => {
    if (!appIdsOfTask(ctx, row.id).includes(target.appId)) return false;
    const restriction = targetIdsOfTask(ctx, row.id);
    if (restriction.length && !restriction.includes(targetId)) return false;
    if (filter?.type && filter.type !== "all" && row.type !== filter.type) return false;
    if (filter?.tag && !(row.tags ?? []).includes(filter.tag)) return false;
    return true;
  }).sort((a, b) => a.title.localeCompare(b.title));
}

export function searchTasksFts(ctx: Ctx, q: string, projectId?: string): string[] {
  const query = ftsQuery(q); if (!query) return [];
  const sql = projectId
    ? "SELECT t.id FROM tasks_fts f JOIN tasks t ON t.rowid = f.rowid WHERE tasks_fts MATCH ? AND t.project_id=? AND t.archived=0 ORDER BY rank LIMIT 200"
    : "SELECT t.id FROM tasks_fts f JOIN tasks t ON t.rowid = f.rowid WHERE tasks_fts MATCH ? AND t.archived=0 ORDER BY rank LIMIT 200";
  try {
    const rows = (projectId
      ? ctx.sqlite.prepare(sql).all(query, projectId)
      : ctx.sqlite.prepare(sql).all(query)) as { id: string }[];
    return rows.map((r) => r.id);
  } catch {
    return []; // malformed FTS syntax should yield no hits, not a 500
  }
}

export function listTasksFiltered(ctx: Ctx, filters: {
  project?: string; app?: string; target?: string; status?: string; priority?: string; type?: string;
  tag?: string; source?: string; q?: string; archived?: boolean; limit?: number; cursor?: string;
  /** Server-side scope (from the caller's API key): applied before pagination. */
  scopeProjects?: string[]; scopeApps?: string[];
}) {
  let rows = listTasksRaw(ctx, filters.project ? resolveProject(ctx, filters.project)?.id : undefined);
  if (filters.project && !resolveProject(ctx, filters.project)) throw notFound("Project");
  // Archived tasks are hidden unless explicitly requested (matches runs/checklists).
  rows = rows.filter((r) => r.archived === (filters.archived ?? false));
  // Scope BEFORE the page limit: filtering a page after slicing would
  // return 0 tasks whenever another app's newer tasks fill the page.
  if (filters.scopeProjects?.length) rows = rows.filter((r) => filters.scopeProjects!.includes(r.projectId));
  if (filters.scopeApps?.length) rows = rows.filter((r) => {
    const ids = appIdsOfTask(ctx, r.id);
    return ids.length > 0 && ids.every((id) => filters.scopeApps!.includes(id));
  });
  if (filters.app) {
    const app = resolveApp(ctx, filters.app, filters.project ? resolveProject(ctx, filters.project)?.id : undefined);
    if (!app) throw notFound("App");
    // An app id from another project must not silently yield an empty list.
    if (filters.project && app.projectId !== resolveProject(ctx, filters.project)?.id) throw notFound("App");
    rows = rows.filter((r) => appIdsOfTask(ctx, r.id).includes(app.id));
  }
  if (filters.target) {
    const tg = resolveTarget(ctx, filters.target) ?? ctx.db.select().from(t.targets).where(eq(t.targets.id, filters.target)).get();
    if (!tg) throw notFound("Target");
    rows = rows.filter((r) => {
      if (!appIdsOfTask(ctx, r.id).includes(tg.appId)) return false;
      const restriction = targetIdsOfTask(ctx, r.id);
      return !restriction.length || restriction.includes(tg.id);
    });
  }
  if (filters.priority) rows = rows.filter((r) => r.priority === filters.priority);
  if (filters.type) rows = rows.filter((r) => r.type === filters.type);
  if (filters.tag) rows = rows.filter((r) => (r.tags ?? []).includes(filters.tag!));
  if (filters.source) rows = rows.filter((r) => r.source === filters.source || (filters.source === "agent" && r.source !== "user" && r.source !== "ci") || (filters.source === "user" && r.source === "user"));
  if (filters.q) {
    const ids = new Set(searchTasksFts(ctx, filters.q, filters.project ? resolveProject(ctx, filters.project)?.id : undefined));
    // fall back to substring for single token misses (FTS should hit most)
    rows = rows.filter((r) => ids.has(r.id) || (r.title + " " + r.description).toLowerCase().includes(filters.q!.toLowerCase()));
  }
  if (filters.status) {
    // With a target, status is within that target's latest build. Without
    // one, unfinished work and problems match on ANY applicable platform: a
    // task failed on Android and untested on iOS is both "failed" and "todo".
    // "passed"/"skipped" need every platform done (the overall status).
    const status = filters.status;
    if (filters.target) rows = rows.filter((r) => latestStatusForTask(ctx, r.id, filters.target) === status);
    else if (status === "todo") rows = rows.filter((r) => taskIsOpen(ctx, r.id));
    else if (["failed", "blocked", "in_progress"].includes(status)) rows = rows.filter((r) => perTargetStatuses(ctx, r.id).some((s) => s.status === status));
    else rows = rows.filter((r) => latestStatusForTask(ctx, r.id) === status);
  }
  const limit = filters.limit ?? 50;
  let start = 0;
  if (filters.cursor) {
    const idx = rows.findIndex((r) => r.id === filters.cursor);
    if (idx >= 0) start = idx + 1;
  }
  const page = rows.slice(start, start + limit);
  return {
    items: page.map((r) => hydrateTask(ctx, r)),
    nextCursor: start + limit < rows.length ? page[page.length - 1]?.id ?? null : null,
    total: rows.length,
  };
}

function latestBuildIdForTarget(ctx: Ctx, targetId: string): string | undefined {
  return (ctx.sqlite.prepare("SELECT id FROM builds WHERE target_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(targetId) as { id: string } | undefined)?.id;
}

/** Targets the task applies to, archived ones included. */
function targetsOfTask(ctx: Ctx, taskId: string) {
  const restriction = new Set(targetIdsOfTask(ctx, taskId));
  return targetsOfApps(ctx, appIdsOfTask(ctx, taskId)).filter((tg) => !restriction.size || restriction.has(tg.id));
}

/** Per-applicable-target status, each from that target's latest build only
 *  (a task tested on build 1 is untested again on build 2). A target with
 *  no build, or no real result on its latest build, is "todo". Archived
 *  targets are skipped: nobody tests them any more. */
function perTargetStatuses(ctx: Ctx, taskId: string): { targetId: string; status: string; updatedAt: number }[] {
  return targetsOfTask(ctx, taskId).filter((tg) => !tg.archived).map((tg) => {
    const buildId = latestBuildIdForTarget(ctx, tg.id);
    const r = buildId ? latestNonTodoResultsForBuild(ctx, buildId).get(taskId) : undefined;
    return { targetId: tg.id, status: r?.status ?? "todo", updatedAt: r?.updatedAt ?? 0 };
  });
}

/** Open = still "todo" or in progress on at least one platform the task
 *  applies to. Passing it on one platform must not close it everywhere. */
export function taskIsOpen(ctx: Ctx, taskId: string): boolean {
  const statuses = perTargetStatuses(ctx, taskId);
  // No targets yet: untested, so open. Only archived targets: nowhere to run it.
  if (!statuses.length) return appIdsOfTask(ctx, taskId).length > 0 && !targetsOfTask(ctx, taskId).length;
  return statuses.some((s) => s.status === "todo" || s.status === "in_progress");
}

export function latestStatusForTask(ctx: Ctx, taskId: string, targetRef?: string): string {
  // Only the latest build of a target counts. Within that build the merged
  // rule applies (placeholders are ignored, deliberate "todo" resets count
  // — see latestNonTodoResultsForBuild).
  if (targetRef) {
    const tg = ctx.db.select().from(t.targets).where(eq(t.targets.id, targetRef)).get() ?? resolveTarget(ctx, targetRef);
    if (tg) {
      const buildId = latestBuildIdForTarget(ctx, tg.id);
      return buildId ? latestNonTodoResultsForBuild(ctx, buildId).get(taskId)?.status ?? "todo" : "todo";
    }
  }
  // No single target: a known problem comes first, so an untested platform
  // never hides a failure on another one. Then unfinished work (the task is
  // only as done as its least-tested platform), then the most recent
  // passed/skipped. Use taskIsOpen to ask "is anything left to test?".
  const statuses = perTargetStatuses(ctx, taskId);
  if (!statuses.length) return "todo";
  for (const status of ["failed", "blocked", "todo", "in_progress"]) {
    if (statuses.some((s) => s.status === status)) return status;
  }
  return [...statuses].sort((a, b) => b.updatedAt - a.updatedAt)[0]!.status;
}

export function tasksForApp(ctx: Ctx, appRef: string) {
  const app = resolveApp(ctx, appRef); if (!app) throw notFound("App");
  return listTasksRaw(ctx, app.projectId).filter((r) => appIdsOfTask(ctx, r.id).includes(app.id));
}

export { appsOfProject, targetsOfApp, targetsOfApps, conflict, getAppLocal };
