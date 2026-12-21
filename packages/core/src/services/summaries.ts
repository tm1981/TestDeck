import { eq } from "drizzle-orm";
import * as t from "../db/schema.js";
import { notFound } from "../utils.js";
import { appsOfProject, latestNonTodoResultsForBuild, recordActivity, resolveApp, resolveProject, targetsOfApp, toCamelBuild, type Ctx } from "./common.js";
import { buildProgress, getBuild, getRun } from "./BuildsRuns.js";
import { getApp, getVersion } from "./hierarchy.js";
import { applicableTasksForTarget } from "./tasks.js";

function targetLatest(ctx: Ctx, targetId: string) {
  const raw = ctx.sqlite.prepare("SELECT * FROM builds WHERE target_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(targetId) as Record<string, unknown> | undefined;
  const b = raw ? toCamelBuild(raw) as unknown as typeof t.builds.$inferSelect : undefined;
  if (!b) return { latestBuild: null, progress: { runs: 0, total: 0, done: 0, passed: 0, failed: 0, blocked: 0, percent: 0 }, failingCount: 0, latestStatusByTask: {} as Record<string, string> };
  const progress = buildProgress(ctx, b.id);
  // Merged across all runs of the latest build (latest real result per task),
  // archived and no-longer-applicable tasks excluded — same definition as
  // the checklist/sidebar.
  const applicable = new Set(applicableTasksForTarget(ctx, targetId).map((tk) => tk.id));
  const latestStatusByTask: Record<string, string> = {};
  for (const r of latestNonTodoResultsForBuild(ctx, b.id).values()) {
    if (!applicable.has(r.taskId)) continue;
    latestStatusByTask[r.taskId] = r.status;
  }
  return { latestBuild: b, progress, failingCount: progress.failed, latestStatusByTask };
}

export function projectSummary(ctx: Ctx, projectRef: string) {
  const project = resolveProject(ctx, projectRef); if (!project) throw notFound("Project");
  const apps = appsOfProject(ctx, project.id).map((app) => ({
    ...app,
    targets: targetsOfApp(ctx, app.id).map((tg) => ({ ...tg, ...targetLatest(ctx, tg.id) })),
    taskCount: ctx.sqlite.prepare("SELECT COUNT(*) c FROM task_apps WHERE app_id=?").get(app.id) as { c: number },
  }));
  // Failures/activity are restricted to this project: join through tasks and
  // filter the activity log to entities owned by the project.
  const failures = ctx.sqlite.prepare(`SELECT res.*, tk.title, b.version, b.build_number, tg.display_name
    FROM results res JOIN test_runs tr ON tr.id=res.run_id JOIN builds b ON b.id=tr.build_id JOIN targets tg ON tg.id=b.target_id
    JOIN tasks tk ON tk.id=res.task_id WHERE res.status='failed' AND tk.project_id=? AND tk.archived=0 ORDER BY res.updated_at DESC LIMIT 20`).all(project.id);
  const owned = new Set<string>([project.id]);
  for (const a of apps) { owned.add(a.id); for (const tg of a.targets) owned.add(tg.id); }
  for (const row of ctx.db.select().from(t.tasks).where(eq(t.tasks.projectId, project.id)).all()) owned.add(row.id);
  for (const row of ctx.db.select().from(t.builds).all()) if (row.targetId && [...owned].some((id) => id === row.targetId)) owned.add(row.id);
  for (const row of ctx.db.select().from(t.testRuns).all()) if (owned.has(row.buildId)) owned.add(row.id);
  for (const row of ctx.db.select().from(t.results).all()) if (owned.has(row.runId)) owned.add(row.id);
  const activity = ctx.db.select().from(t.activityLog).all().filter((a) => owned.has(a.entityId)).sort((a, b) => b.createdAt - a.createdAt).slice(0, 20);
  return { project, apps, recentFailures: failures, recentActivity: activity };
}

export function appSummary(ctx: Ctx, appRef: string, projectRef?: string) {
  const app = getApp(ctx, appRef, projectRef);
  const targets = targetsOfApp(ctx, app.id).map((tg) => ({ ...tg, ...targetLatest(ctx, tg.id) }));
  const versions = ctx.db.select().from(t.appVersions).where(eq(t.appVersions.appId, app.id)).all();
  const versionsRollup = versions.map((v) => ({
    ...v,
    targets: targets.map((tg) => {
      const builds = (ctx.sqlite.prepare("SELECT * FROM builds WHERE target_id=? AND app_version_id=? ORDER BY created_at DESC LIMIT 1").all(tg.id, v.id) as Record<string, unknown>[]).map(toCamelBuild) as unknown as typeof t.builds.$inferSelect[];
      const b = builds[0];
      return { targetId: tg.id, displayName: tg.displayName, platform: tg.platform, build: b ?? null, progress: b ? buildProgress(ctx, b.id) : null };
    }),
  }));
  const tasks = ctx.db.select().from(t.tasks).where(eq(t.tasks.projectId, app.projectId)).all()
    .filter((tk) => ctx.db.select().from(t.taskApps).where(eq(t.taskApps.taskId, tk.id)).all().some((r) => r.appId === app.id));
  const failing = tasks.filter((tk) => Object.values(targets.flatMap((tg) => Object.entries(tg.latestStatusByTask))).some(([id, s]) => id === tk.id && s === "failed"));
  return { app, targets, versions: versionsRollup, taskCount: tasks.length, failingTasks: failing.map((tk) => ({ ...tk, appIds: ctx.db.select().from(t.taskApps).where(eq(t.taskApps.taskId, tk.id)).all().map((r) => r.appId) })) };
}

export function appVersionMatrix(ctx: Ctx, versionRef: string) {
  const v = getVersion(ctx, versionRef);
  const app = getApp(ctx, v.appId);
  const targets = targetsOfApp(ctx, app.id).map((tg) => {
    const builds = (ctx.sqlite.prepare("SELECT * FROM builds WHERE target_id=? AND app_version_id=? ORDER BY created_at DESC LIMIT 1").all(tg.id, v.id) as Record<string, unknown>[]).map(toCamelBuild) as unknown as typeof t.builds.$inferSelect[];
    const b = builds[0];
    const latest: Record<string, string> = {};
    if (b) for (const r of latestNonTodoResultsForBuild(ctx, b.id).values()) latest[r.taskId] = r.status;
    return { target: tg, build: b ?? null, latest };
  });
  const allTasks = new Map<string, typeof t.tasks.$inferSelect>();
  for (const tg of targets) if (tg.build) for (const tk of applicableTasksForTarget(ctx, tg.target.id)) allTasks.set(tk.id, tk);
  return { version: v, app, targets, tasks: [...allTasks.values()] };
}

export function compareBuilds(ctx: Ctx, aRef: string, bRef: string) {
  const a = getBuild(ctx, aRef); const b = getBuild(ctx, bRef);
  if (a.targetId !== b.targetId) throw new Error("Builds must belong to the same target");
  // Merged status per build (latest real result across all its runs), not
  // just the latest run: a smoke run started on the newer build must not
  // hide a regression recorded by an earlier run of the same build.
  const statuses = (buildId: string) => {
    const m = new Map<string, { status: string; note: string }>();
    for (const r of latestNonTodoResultsForBuild(ctx, buildId).values()) m.set(r.taskId, { status: r.status, note: r.note });
    return m;
  };
  const ma = statuses(a.id); const mb = statuses(b.id);
  const ids = new Set([...ma.keys(), ...mb.keys()]);
  const changes = [...ids].map((taskId) => {
    const ra = ma.get(taskId); const rb = mb.get(taskId);
    const task = ctx.db.select().from(t.tasks).where(eq(t.tasks.id, taskId)).get();
    return { taskId, title: task?.title ?? taskId, a: ra?.status ?? "todo", b: rb?.status ?? "todo", noteA: ra?.note ?? "", noteB: rb?.note ?? "", changed: ra?.status !== rb?.status, regression: ra?.status === "passed" && rb?.status === "failed", improvement: ra?.status === "failed" && rb?.status === "passed" };
  }).filter((c) => c.changed).sort((x, y) => Number(y.regression) - Number(x.regression));
  return { a, b, changes, regressions: changes.filter((c) => c.regression), improvements: changes.filter((c) => c.improvement) };
}

export function agentInbox(ctx: Ctx, since?: number) {
  const sinceMs = since ?? 0;
  const rows = ctx.db.select().from(t.tasks).all().filter((tk) => tk.source !== "user" && tk.source !== "ci" && !tk.archived && tk.createdAt > sinceMs)
    .sort((a, b) => b.createdAt - a.createdAt);
  return rows.map((tk) => ({ ...tk, appIds: ctx.db.select().from(t.taskApps).where(eq(t.taskApps.taskId, tk.id)).all().map((r) => r.appId), targetIds: ctx.db.select().from(t.taskTargets).where(eq(t.taskTargets.taskId, tk.id)).all().map((r) => r.targetId) }));
}

export { recordActivity };
