import { and, eq, sql } from "drizzle-orm";
import { newId } from "../db/client.js";
import * as t from "../db/schema.js";
import { AppError, notFound } from "../utils.js";
import { latestNonTodoResultsForBuild, recordActivity, resolveApp, resolveProject, resolveTarget, toCamelBuild, type Ctx, type LatestResultForBuild } from "./common.js";
import { applicableTasksForTarget, getTask } from "./tasks.js";

export function listBuilds(ctx: Ctx, targetRef: string) {
  const tg = resolveTarget(ctx, targetRef) ?? ctx.db.select().from(t.targets).where(eq(t.targets.id, targetRef)).get();
  if (!tg) throw notFound("Target");
  const rows = ctx.sqlite.prepare("SELECT * FROM builds WHERE target_id=? ORDER BY created_at DESC, rowid DESC").all(tg.id) as Record<string, unknown>[];
  return rows.map(toCamelBuild) as unknown as typeof t.builds.$inferSelect[];
}

export function resolveTargetByPath(ctx: Ctx, projectRef: string, appRef: string, platform: string) {
  const project = resolveProject(ctx, projectRef); if (!project) throw notFound("Project");
  const app = resolveApp(ctx, appRef, project.id); if (!app) throw notFound("App");
  const rows = ctx.db.select().from(t.targets).where(eq(t.targets.appId, app.id)).all();
  const tg = rows.find((r) => r.platform === platform || r.displayName === platform || r.id === platform);
  if (!tg) throw notFound("Target");
  return tg;
}

export function createBuild(ctx: Ctx, input: {
  target: string; version: string; buildNumber: string; channel?: string;
  appVersion?: string; appVersionId?: string; notes?: string; startRun?: string;
}, pathTarget?: { project: string; app: string; platform: string }) {
  let targetId = input.target;
  if (pathTarget) targetId = resolveTargetByPath(ctx, pathTarget.project, pathTarget.app, pathTarget.platform).id;
  else {
    const tg = resolveTarget(ctx, input.target) ?? ctx.db.select().from(t.targets).where(eq(t.targets.id, input.target)).get();
    if (!tg) throw notFound("Target");
    targetId = tg.id;
  }
  const target = ctx.db.select().from(t.targets).where(eq(t.targets.id, targetId)).get();
  if (!target) throw notFound("Target");
  let appVersionId: string | null = null;
  const verRef = input.appVersionId ?? input.appVersion;
  if (verRef) {
    // The version must belong to this target's app — never a same-named
    // version from another app, and never an explicit id from another app.
    const byId = ctx.db.select().from(t.appVersions).where(eq(t.appVersions.id, verRef)).get();
    const v = byId
      ? (byId.appId === target.appId ? byId : undefined)
      : ctx.db.select().from(t.appVersions).where(eq(t.appVersions.appId, target.appId)).all().filter((x) => x.name === verRef)[0];
    if (!v) throw notFound("App version");
    appVersionId = v.id;
  }
  // Build + auto-started run are atomic: a bad startRun must not orphan a build.
  const { build: row, run } = ctx.sqlite.transaction(() => {
    const inserted = ctx.db.insert(t.builds).values({
      id: newId("bld"), targetId, version: input.version, buildNumber: String(input.buildNumber),
      channel: input.channel ?? "internal", appVersionId, notes: input.notes ?? "", createdBy: ctx.actor.name,
    }).returning().get();
    recordActivity(ctx, "build", inserted.id, "create", `${inserted.version} (${inserted.buildNumber}) ${inserted.channel} by ${ctx.actor.name}`);
    const r = input.startRun ? startRun(ctx, inserted.id, { filter: input.startRun as "all" | "smoke" | "regression" }) : null;
    return { build: inserted, run: r };
  })();
  return { build: row, run };
}

export function getBuild(ctx: Ctx, ref: string) {
  const b = ctx.db.select().from(t.builds).where(eq(t.builds.id, ref)).get();
  if (!b) throw notFound("Build"); return b;
}

export function startRun(ctx: Ctx, buildRef: string, opts: { filter?: string; tag?: string } = {}) {
  const build = getBuild(ctx, buildRef);
  const filter = (opts.filter ?? "all") as string;
  if (!["all", "smoke", "regression"].includes(filter)) throw new AppError("BAD_FILTER", "filter must be all|smoke|regression", 400);
  const tasks = applicableTasksForTarget(ctx, build.targetId, { type: filter === "all" ? undefined : filter, tag: opts.tag });
  const run = ctx.sqlite.transaction(() => {
    const inserted = ctx.db.insert(t.testRuns).values({
      id: newId("run"), buildId: build.id, filterType: filter, filterTag: opts.tag ?? null, createdBy: ctx.actor.name,
    }).returning().get();
    for (const task of tasks) {
      ctx.db.insert(t.results).values({ id: newId("res"), runId: inserted.id, taskId: task.id, status: "todo", tester: ctx.actor.name }).run();
    }
    recordActivity(ctx, "run", inserted.id, "start", `${filter} run for build ${build.version} (${build.buildNumber}) — ${tasks.length} tasks`);
    return inserted;
  })();
  return getRun(ctx, run.id);
}

export function getRun(ctx: Ctx, ref: string) {
  const run = ctx.db.select().from(t.testRuns).where(eq(t.testRuns.id, ref)).get();
  if (!run) throw notFound("Test run");
  const build = getBuild(ctx, run.buildId);
  // In the order they were added: marking a task must not move it in the list.
  const results = ctx.db.select().from(t.results).where(eq(t.results.runId, run.id)).orderBy(sql`rowid`).all();
  const enriched = results.map((r) => {
    const task = ctx.db.select().from(t.tasks).where(eq(t.tasks.id, r.taskId)).get();
    return { ...r, task: task ? { id: task.id, title: task.title, description: task.description, steps: task.steps, expected: task.expected, tags: task.tags, priority: task.priority, type: task.type, source: task.source } : null };
  });
  return { ...run, build, results: enriched };
}

export function completeRun(ctx: Ctx, ref: string) {
  const run = ctx.db.select().from(t.testRuns).where(eq(t.testRuns.id, ref)).get();
  if (!run) throw notFound("Test run");
  if (run.status === "completed") throw new AppError("ALREADY_COMPLETED", "Run is already completed", 409);
  ctx.db.update(t.testRuns).set({ status: "completed", completedAt: Date.now() }).where(eq(t.testRuns.id, run.id)).run();
  recordActivity(ctx, "run", run.id, "complete", `by ${ctx.actor.name}`);
  return getRun(ctx, run.id);
}

export function pullNewTasks(ctx: Ctx, ref: string, opts: { filter?: string; tag?: string } = {}) {
  const run = ctx.db.select().from(t.testRuns).where(eq(t.testRuns.id, ref)).get();
  if (!run) throw notFound("Test run");
  if (run.status !== "open") throw new AppError("RUN_CLOSED", "Cannot pull tasks into a completed run", 409);
  const build = getBuild(ctx, run.buildId);
  const existing = new Set(ctx.db.select().from(t.results).where(eq(t.results.runId, run.id)).all().map((r) => r.taskId));
  const filterType = opts.filter ?? (run.filterType === "all" ? undefined : run.filterType);
  const candidates = applicableTasksForTarget(ctx, build.targetId, { type: filterType, tag: opts.tag ?? run.filterTag ?? undefined });
  const added: string[] = [];
  for (const task of candidates) {
    if (!existing.has(task.id)) {
      ctx.db.insert(t.results).values({ id: newId("res"), runId: run.id, taskId: task.id, status: "todo", tester: ctx.actor.name }).run();
      added.push(task.id);
    }
  }
  if (added.length) recordActivity(ctx, "run", run.id, "pull_new_tasks", `${added.length} tasks added`);
  return { run: getRun(ctx, run.id), added };
}

const RESULT_STATUSES = ["todo", "in_progress", "passed", "failed", "blocked", "skipped"];

export function recordResult(ctx: Ctx, runRef: string, input: { task: string; status: string; note?: string }) {
  const run = ctx.db.select().from(t.testRuns).where(eq(t.testRuns.id, runRef)).get();
  if (!run) throw notFound("Test run");
  if (run.status !== "open") throw new AppError("RUN_CLOSED", "Run is completed", 409);
  if (!RESULT_STATUSES.includes(input.status)) throw new AppError("BAD_STATUS", `status must be one of ${RESULT_STATUSES.join("|")}`, 400);
  const byId = ctx.db.select().from(t.tasks).where(eq(t.tasks.id, input.task)).get();
  let task = byId;
  if (!task) {
    // Title fallback only within this run's target — titles repeat across projects.
    const build = getBuild(ctx, run.buildId);
    task = applicableTasksForTarget(ctx, build.targetId, { type: run.filterType === "all" ? undefined : run.filterType })
      .find((x) => x.title === input.task);
  }
  if (!task) throw notFound("Task");
  const existing = ctx.db.select().from(t.results).where(eq(t.results.runId, run.id)).all().find((r) => r.taskId === task.id);
  if (existing) {
    // Adding a note keeps the status, so Undo still goes back past it.
    if (existing.status !== input.status) rememberForUndo(ctx, existing);
    // Only overwrite the note when a new one was actually supplied. A
    // deliberate "todo" is flagged explicitTodo so it counts as a real
    // reset instead of being mistaken for a run-seeded placeholder.
    ctx.db.update(t.results).set({ status: input.status, explicitTodo: input.status === "todo", ...(input.note !== undefined ? { note: input.note } : {}), tester: ctx.actor.name, updatedAt: Date.now() }).where(eq(t.results.id, existing.id)).run();
    recordActivity(ctx, "result", existing.id, "update", `${task.title}: ${existing.status} -> ${input.status}`);
    return ctx.db.select().from(t.results).where(eq(t.results.id, existing.id)).get()!;
  }
  const build = getBuild(ctx, run.buildId);
  const applicable = applicableTasksForTarget(ctx, build.targetId, { type: run.filterType === "all" ? undefined : run.filterType }).some((x) => x.id === task.id);
  if (!applicable) throw new AppError("NOT_IN_RUN", "Task is not applicable to this run's target/filter", 400);
  const row = ctx.db.insert(t.results).values({ id: newId("res"), runId: run.id, taskId: task.id, status: input.status, note: input.note ?? "", tester: ctx.actor.name, explicitTodo: input.status === "todo" }).returning().get();
  rememberForUndo(ctx, { ...row, status: "todo", note: "", explicitTodo: false });
  recordActivity(ctx, "result", row.id, "create", `${task.title}: ${input.status}`);
  return row;
}

function rememberForUndo(ctx: Ctx, before: typeof t.results.$inferSelect) {
  const { status, note, tester, updatedAt, explicitTodo } = before;
  const values = { status, note, tester, updatedAt, explicitTodo };
  ctx.db.insert(t.resultUndo).values({ resultId: before.id, ...values }).onConflictDoUpdate({ target: t.resultUndo.resultId, set: values }).run();
}

/**
 * Put a result back exactly as it was before its last status change: status,
 * note, tester and date. Recording the old status again would not do: a new
 * "todo" counts as a deliberate reset and a new date outranks other runs, so
 * either could hide a real result from another run of the same build.
 */
export function undoResult(ctx: Ctx, runId: string, taskId: string, input: { updatedAt: number }) {
  const run = ctx.db.select().from(t.testRuns).where(eq(t.testRuns.id, runId)).get();
  if (!run) throw notFound("Test run");
  if (run.status !== "open") throw new AppError("RUN_CLOSED", "Run is completed", 409);
  const current = ctx.db.select().from(t.results).where(and(eq(t.results.runId, runId), eq(t.results.taskId, taskId))).get();
  if (!current) throw notFound("Result");
  if (current.updatedAt !== input.updatedAt) throw new AppError("RESULT_CHANGED", "This result has changed since then", 409);
  const before = ctx.db.select().from(t.resultUndo).where(eq(t.resultUndo.resultId, current.id)).get();
  if (!before) throw new AppError("NOTHING_TO_UNDO", "There is nothing to undo", 409);
  const { resultId, ...restored } = before;
  ctx.db.update(t.results).set(restored).where(eq(t.results.id, resultId)).run();
  ctx.db.delete(t.resultUndo).where(eq(t.resultUndo.resultId, resultId)).run();
  recordActivity(ctx, "result", resultId, "undo", `${current.status} -> ${restored.status}`);
  return ctx.db.select().from(t.results).where(eq(t.results.id, resultId)).get()!;
}

/** Simple checklist for one platform: every applicable task, latest result on the latest build. */
/** Latest run of a build with the given filter (defaults to "all"). */
function latestRunForBuildFilter(ctx: Ctx, buildId: string, filterType = "all") {
  const rows = ctx.db.select().from(t.testRuns).where(eq(t.testRuns.buildId, buildId)).all()
    .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1));
  return rows.find((r) => r.filterType === filterType);
}

/** Start an "all" run, carrying over the latest result per task from every
 *  earlier run of the build (all / smoke / regression / tag, including
 *  deliberate "todo" resets), so marking after a completion doesn't reset
 *  the checklist. */
function startChecklistRun(ctx: Ctx, buildId: string) {
  const previous = latestNonTodoResultsForBuild(ctx, buildId); // capture before starting
  const run = startRun(ctx, buildId, { filter: "all" });
  // startRun pre-seeds a "todo" row per task — carry the merged results over
  // by updating those placeholders (tasks no longer applicable have none).
  const placeholders = ctx.db.select().from(t.results).where(eq(t.results.runId, run.id)).all();
  for (const r of previous.values()) {
    const placeholder = placeholders.find((x) => x.taskId === r.taskId && x.status === "todo");
    if (placeholder) {
      ctx.db.update(t.results).set({ status: r.status, note: r.note, tester: r.tester, updatedAt: r.updatedAt, explicitTodo: r.explicitTodo }).where(eq(t.results.id, placeholder.id)).run();
    }
  }
  return run;
}

export function targetChecklist(ctx: Ctx, targetRef: string) {
  const target = ctx.db.select().from(t.targets).where(eq(t.targets.id, targetRef)).get();
  if (!target) throw notFound("Target");
  const app = ctx.db.select().from(t.apps).where(eq(t.apps.id, target.appId)).get();
  const project = app ? ctx.db.select().from(t.projects).where(eq(t.projects.id, app.projectId)).get() : undefined;
  const builds = listBuilds(ctx, target.id);
  const latestBuild = builds[0] ?? null;
  // Marking writes into the latest "all" run (creating one if needed);
  // a smoke/regression/tag run registered by CI must not block marking.
  const latestRun = latestBuild ? latestRunForBuildFilter(ctx, latestBuild.id) : undefined;
  // Status comes from the merged view across every run of the latest build:
  // a "todo" placeholder in the "all" run must never mask a real result
  // recorded by a smoke/tag run (or vice versa).
  const byTask = latestBuild ? latestNonTodoResultsForBuild(ctx, latestBuild.id) : new Map<string, LatestResultForBuild>();
  const items = applicableTasksForTarget(ctx, target.id).map((task) => {
    const result = byTask.get(task.id);
    return {
      ...task, appIds: ctx.db.select().from(t.taskApps).where(eq(t.taskApps.taskId, task.id)).all().map((r) => r.appId),
      status: result?.status ?? "todo", note: result?.note ?? "", tester: result?.tester ?? null, updatedAt: result?.updatedAt ?? null,
      resultFilter: result ? result.filterType : null,
    };
  });
  const done = items.filter((i) => i.status !== "todo").length;
  return {
    target, app, project, latestBuild, runId: latestRun?.id ?? null, runStatus: latestRun?.status ?? null,
    items, progress: { total: items.length, done, passed: items.filter((i) => i.status === "passed").length, failed: items.filter((i) => i.status === "failed").length, blocked: items.filter((i) => i.status === "blocked").length, percent: items.length ? Math.round((done / items.length) * 100) : 0 },
  };
}

/**
 * Mark a task on a platform. Internally uses the latest build's open run;
 * creates a run (and, if needed, a manual placeholder build) on first use,
 * so the UI never has to think about builds/runs.
 */
export function recordTargetResult(ctx: Ctx, targetRef: string, input: { task: string; status: string; note?: string }) {
  const checklist = targetChecklist(ctx, targetRef);
  if (!checklist.items.some((i) => i.id === input.task)) throw new AppError("NOT_APPLICABLE", "Task does not apply to this platform", 400);
  let runId = checklist.runId;
  if (!runId || checklist.runStatus !== "open") {
    const build = checklist.latestBuild ?? createBuild(ctx, { target: targetRef, version: "manual", buildNumber: "—", channel: "internal", notes: "Auto-created when marking a result from the platform checklist." }).build;
    // New "all" run inherits the previous run's marks (see startChecklistRun).
    runId = startChecklistRun(ctx, build.id).id;
  }
  const result = recordResult(ctx, runId, input);
  return { result, checklist: targetChecklist(ctx, targetRef) };
}

export function buildProgress(ctx: Ctx, buildId: string) {
  // Merged across every run of the build (latest real result per task) —
  // reading only the latest run would lose failures the moment a new run
  // seeded "todo" placeholders. Only tasks still applicable to the build's
  // target count (restricting a task away must drop it from progress too).
  // Denominator is the distinct applicable tasks ever snapshotted into a
  // run of this build (archived excluded).
  const runs = ctx.db.select().from(t.testRuns).where(eq(t.testRuns.buildId, buildId)).all();
  const build = ctx.db.select().from(t.builds).where(eq(t.builds.id, buildId)).get();
  const applicable = build ? new Set(applicableTasksForTarget(ctx, build.targetId).map((tk) => tk.id)) : null;
  const isCounted = (taskId: string) => {
    if (applicable && !applicable.has(taskId)) return false;
    return ctx.db.select().from(t.tasks).where(eq(t.tasks.id, taskId)).get()?.archived !== true;
  };
  const distinct = (ctx.sqlite.prepare(
    `SELECT DISTINCT res.task_id AS taskId FROM results res JOIN test_runs tr ON tr.id = res.run_id WHERE tr.build_id = ?`,
  ).all(buildId) as { taskId: string }[]).filter((r) => isCounted(r.taskId));
  const total = distinct.length;
  let done = 0, passed = 0, failed = 0, blocked = 0;
  for (const r of latestNonTodoResultsForBuild(ctx, buildId).values()) {
    if (!isCounted(r.taskId)) continue;
    if (r.status === "todo") continue; // deliberate reset: back to untested
    done++; if (r.status === "passed") passed++; if (r.status === "failed") failed++; if (r.status === "blocked") blocked++;
  }
  return { runs: runs.length, total, done, passed, failed, blocked, percent: total ? Math.round((done / total) * 100) : 0 };
}
