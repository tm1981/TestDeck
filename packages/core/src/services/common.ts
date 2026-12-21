import { eq } from "drizzle-orm";
import type { DB, SqliteDb } from "../db/client.js";
import { newId } from "../db/client.js";
import * as t from "../db/schema.js";
import type { Actor } from "../utils.js";

export interface Ctx { db: DB; sqlite: SqliteDb; actor: Actor; now?: () => number; }
export const nowMs = () => Date.now();

export function recordActivity(ctx: Ctx, entityType: string, entityId: string, action: string, details = ""): void {
  ctx.db.insert(t.activityLog).values({
    id: newId("act"), actor: ctx.actor.name, entityType, entityId, action, details,
    createdAt: ctx.now?.() ?? nowMs(),
  }).run();
}

export function resolveProject(ctx: Ctx, ref: string) {
  const p = ctx.db.select().from(t.projects).where(eq(t.projects.id, ref)).get()
    ?? ctx.db.select().from(t.projects).where(eq(t.projects.slug, ref)).get();
  if (!p) return null;
  return p;
}
export function resolveApp(ctx: Ctx, ref: string, projectId?: string) {
  const byId = ctx.db.select().from(t.apps).where(eq(t.apps.id, ref)).get();
  // With a project given, never return another project's app (by id or slug).
  if (byId) return projectId && byId.projectId !== projectId ? null : byId;
  const rows = ctx.db.select().from(t.apps).where(eq(t.apps.slug, ref)).all();
  if (projectId) return rows.find((r) => r.projectId === projectId) ?? null;
  return rows.length === 1 ? rows[0]! : null; // slug alone must be unique
}
export function resolveTarget(ctx: Ctx, ref: string) {
  const r = ctx.db.select().from(t.targets).where(eq(t.targets.id, ref)).get();
  if (r) return r;
  // platform names like "Android" only if unique; caller should prefer ids/slugs
  const rows = ctx.db.select().from(t.targets).where(eq(t.targets.platform, ref)).all();
  return rows.length === 1 ? rows[0]! : null;
}
export function resolveTask(ctx: Ctx, ref: string) {
  return ctx.db.select().from(t.tasks).where(eq(t.tasks.id, ref)).get() ?? null;
}
export function resolveBuild(ctx: Ctx, ref: string) {
  return ctx.db.select().from(t.builds).where(eq(t.builds.id, ref)).get() ?? null;
}
export function resolveRun(ctx: Ctx, ref: string) {
  return ctx.db.select().from(t.testRuns).where(eq(t.testRuns.id, ref)).get() ?? null;
}

export function appIdsOfTask(ctx: Ctx, taskId: string): string[] {
  return ctx.db.select().from(t.taskApps).where(eq(t.taskApps.taskId, taskId)).all().map((r) => r.appId);
}
export function targetIdsOfTask(ctx: Ctx, taskId: string): string[] {
  return ctx.db.select().from(t.taskTargets).where(eq(t.taskTargets.taskId, taskId)).all().map((r) => r.targetId);
}
export function appsOfProject(ctx: Ctx, projectId: string) {
  return ctx.db.select().from(t.apps).where(eq(t.apps.projectId, projectId)).all();
}
export function targetsOfApp(ctx: Ctx, appId: string) {
  return ctx.db.select().from(t.targets).where(eq(t.targets.appId, appId)).all();
}
export function targetsOfApps(ctx: Ctx, appIds: string[]) {
  const out: typeof t.targets.$inferSelect[] = [];
  for (const a of appIds) out.push(...targetsOfApp(ctx, a));
  return out;
}

export interface LatestResultForBuild {
  taskId: string; status: string; note: string; tester: string; updatedAt: number;
  runId: string; filterType: string; filterTag: string | null; explicitTodo: boolean;
}

/**
 * The single source of truth for "what is this task's status on this build":
 * the most recent real result per task across ALL runs of the build
 * (all / smoke / regression / tag runs), newest `updated_at` first, then
 * newest run, then latest inserted. Automatic "todo" placeholders are
 * excluded because every run seeds one per task — counting them would
 * erase a real result from an earlier run the moment a new run starts.
 * A "todo" recorded deliberately (explicitTodo, via recordResult) IS
 * included: it is a real reset, not a placeholder. Checklist, sidebar
 * failing counts, summaries and build progress all read from here.
 */
export function latestNonTodoResultsForBuild(ctx: Ctx, buildId: string): Map<string, LatestResultForBuild> {
  const rows = ctx.sqlite.prepare(
    `SELECT res.task_id AS taskId, res.status, res.note, res.tester, res.updated_at AS updatedAt,
            res.run_id AS runId, tr.filter_type AS filterType, tr.filter_tag AS filterTag,
            res.explicit_todo AS explicitTodo
     FROM results res JOIN test_runs tr ON tr.id = res.run_id
     WHERE tr.build_id = ? AND (res.status <> 'todo' OR res.explicit_todo = 1)
     ORDER BY res.updated_at DESC, tr.created_at DESC, res.rowid DESC`,
  ).all(buildId) as (Omit<LatestResultForBuild, "explicitTodo"> & { explicitTodo: number })[];
  const byTask = new Map<string, LatestResultForBuild>();
  for (const r of rows) if (!byTask.has(r.taskId)) byTask.set(r.taskId, { ...r, explicitTodo: r.explicitTodo === 1 });
  return byTask;
}

/** Task is applicable to target if target's app is in task.apps and (no restriction or target in restriction). */
export function taskAppliesToTarget(ctx: Ctx, taskId: string, targetId: string): boolean {
  const target = ctx.db.select().from(t.targets).where(eq(t.targets.id, targetId)).get();
  if (!target) return false;
  if (!appIdsOfTask(ctx, taskId).includes(target.appId)) return false;
  const restriction = targetIdsOfTask(ctx, taskId);
  if (restriction.length === 0) return true;
  return restriction.includes(targetId);
}

export function latestRunForBuild(ctx: Ctx, buildId: string) {
  const rows = ctx.sqlite.prepare("SELECT * FROM test_runs WHERE build_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1").all(buildId) as Record<string, unknown>[];
  return rows[0] ?? null;
}
export function latestBuildForTarget(ctx: Ctx, targetId: string) {
  const rows = ctx.sqlite.prepare("SELECT * FROM builds WHERE target_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1").all(targetId) as Record<string, unknown>[];
  return rows[0] ? toCamelBuild(rows[0]) : null;
}

/** Raw SQLite rows use snake_case; the API/UI expect camelCase (as Drizzle returns). */
export function toCamelBuild(row: Record<string, unknown>): Record<string, unknown> {
  const { target_id, build_number, app_version_id, created_by, created_at, ...rest } = row as Record<string, unknown>;
  return { ...rest, targetId: target_id, buildNumber: build_number, appVersionId: app_version_id ?? null, createdBy: created_by, createdAt: created_at };
}
