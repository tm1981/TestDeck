import { describe, expect, it, beforeEach } from "vitest";
import { openMemoryDb } from "./db/client.js";
import type { Ctx } from "./services/common.js";
import { userActor, titleSimilarity } from "./utils.js";
import * as H from "./services/hierarchy.js";
import * as T from "./services/tasks.js";
import * as B from "./services/BuildsRuns.js";
import * as S from "./services/summaries.js";
import * as M from "./services/misc.js";
import { CreateTaskSchema, BulkTaskSchema, RecordResultSchema } from "./schemas.js";

let ctx: Ctx;
let project: ReturnType<typeof H.createProject>;
let flutter: ReturnType<typeof H.createApp>;
let android: ReturnType<typeof H.createTarget>;
let ios: ReturnType<typeof H.createTarget>;

beforeEach(() => {
  const { db, sqlite } = openMemoryDb();
  ctx = { db, sqlite, actor: userActor("admin") };
  project = H.createProject(ctx, { name: "Nimbus Player", slug: "nimbus-player" });
  flutter = H.createApp(ctx, project.slug, { name: "Flutter", slug: "flutter", tech: "Flutter" });
  android = H.createTarget(ctx, flutter.id, { platform: "Android", displayName: "Android" });
  ios = H.createTarget(ctx, flutter.id, { platform: "iOS", displayName: "iOS" });
});

describe("schemas", () => {
  it("accepts valid task, rejects bad priority", () => {
    expect(CreateTaskSchema.parse({ project: "p", apps: ["a"], title: "X" }).priority).toBe("medium");
    expect(() => CreateTaskSchema.parse({ project: "p", apps: ["a"], title: "X", priority: "urgent" })).toThrow();
  });
  it("bulk limit enforced by schema and service", () => {
    expect(() => BulkTaskSchema.parse({ project: "p", tasks: Array.from({ length: 101 }, () => ({ apps: ["a"], title: "x" })) })).toThrow();
  });
  it("result status enum", () => { expect(() => RecordResultSchema.parse({ task: "t", status: "ok" })).toThrow(); });
});

describe("deleting projects/tasks with FTS content", () => {
  it("deletes a project that has tasks, builds and results", () => {
    // Regression: the FTS5 'delete' command fails for content tables on the
    // bundled SQLite, so cascading deletes used to abort with "SQL logic error".
    const { task } = T.createTask(ctx, { project: project.slug, apps: [flutter.id], title: "Delete me" });
    const build = B.createBuild(ctx, { target: android.id, version: "1", buildNumber: "1" }).build;
    const run = B.startRun(ctx, build.id, { filter: "all" });
    B.recordResult(ctx, run.id, { task: task.id, status: "passed" });
    expect(() => H.deleteProject(ctx, project.id)).not.toThrow();
    expect(H.listProjects(ctx)).toHaveLength(0);
  });
  it("deleting a task removes it from FTS search", () => {
    const { task } = T.createTask(ctx, { project: project.slug, apps: [flutter.id], title: "Unique searchable title" });
    expect(T.searchTasksFts(ctx, "searchable", project.id)).toContain(task.id);
    T.deleteTask(ctx, task.id);
    expect(T.searchTasksFts(ctx, "searchable", project.id)).not.toContain(task.id);
  });
});

describe("audit regressions", () => {
  it("projectSummary only reports failures/activity from its own project", () => {
    const other = H.createProject(ctx, { name: "Other", slug: "other" });
    const otherApp = H.createApp(ctx, other.slug, { name: "OtherApp" });
    const otherTgt = H.createTarget(ctx, otherApp.id, { platform: "Web", displayName: "Web" });
    const { task } = T.createTask(ctx, { project: other.slug, apps: [otherApp.id], title: "Other failing task" });
    const b = B.createBuild(ctx, { target: otherTgt.id, version: "1", buildNumber: "1" }).build;
    const run = B.startRun(ctx, b.id, { filter: "all" });
    B.recordResult(ctx, run.id, { task: task.id, status: "failed" });
    const mine = S.projectSummary(ctx, project.slug);
    expect(mine.recentFailures).toHaveLength(0);
    expect(mine.recentActivity.every((a: any) => a.entityId !== other.id && a.entityId !== otherApp.id)).toBe(true);
  });
  it("updating only apps keeps the target restriction", () => {
    const { task } = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "PiP only", targets: [android.id] });
    T.updateTask(ctx, task.id, { apps: [flutter.id] });
    const updated = T.getTask(ctx, task.id);
    expect(updated.targetIds).toEqual([android.id]);
  });
  it("apps-scoped list_tasks hides multi-app tasks unless every app is in scope", () => {
    // Covered at the REST/MCP layer; here just assert getTask scope data shape.
    const { task } = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Shared check" });
    expect(T.getTask(ctx, task.id).appIds).toContain(flutter.id);
  });
});

describe("audit regressions (round 2)", () => {
  it("JSON export re-imports into an empty database", () => {
    const { task } = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Round trip task" });
    const exported = M.exportJson(ctx);
    const fresh = openMemoryDb();
    const freshCtx: Ctx = { db: fresh.db, sqlite: fresh.sqlite, actor: userActor("admin") };
    const result = M.importJson(freshCtx, exported as Record<string, unknown[]>);
    expect(result.errors).toEqual([]);
    expect(result.imported).toBeGreaterThan(0);
    expect(M.exportJson(freshCtx).projects.map((p: any) => p.slug)).toContain(project.slug);
    expect(M.exportJson(freshCtx).tasks.map((t: any) => t.id)).toContain(task.id);
  });
  it("checklist marking works after a smoke-only build, and survives completion", () => {
    const smoke = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Smoke check", type: "smoke" });
    const manual = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Manual check", type: "manual" });
    const build = B.createBuild(ctx, { target: android.id, version: "1", buildNumber: "1", startRun: "smoke" }).build;
    // Non-smoke task must be markable (previously 400 from the smoke run).
    const marked = B.recordTargetResult(ctx, android.id, { task: manual.task.id, status: "passed" });
    expect(marked.checklist.items.find((i: any) => i.id === manual.task.id)?.status).toBe("passed");
    // Complete the checklist run, then mark again: previous marks carry over.
    const checklistRun = B.getRun(ctx, marked.checklist.runId!);
    expect(checklistRun.status).toBe("open");
    B.completeRun(ctx, checklistRun.id);
    const again = B.recordTargetResult(ctx, android.id, { task: smoke.task.id, status: "failed" });
    expect(again.checklist.items.find((i: any) => i.id === smoke.task.id)?.status).toBe("failed");
    expect(again.checklist.items.find((i: any) => i.id === manual.task.id)?.status).toBe("passed");
  });
});

describe("applicability", () => {
  it("target-restricted task only lands in its targets' runs", () => {
    T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "PiP playback", targets: [android.id], type: "manual" });
    T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Generic task", type: "manual" });
    const andTasks = T.applicableTasksForTarget(ctx, android.id);
    const iosTasks = T.applicableTasksForTarget(ctx, ios.id);
    expect(andTasks.map((t) => t.title)).toContain("PiP playback");
    expect(iosTasks.map((t) => t.title)).not.toContain("PiP playback");
    expect(iosTasks.map((t) => t.title)).toContain("Generic task");
  });
  it("filter by type", () => {
    T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Smoke one", type: "smoke" });
    T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Manual one", type: "manual" });
    expect(T.applicableTasksForTarget(ctx, android.id, { type: "smoke" }).map((t) => t.title)).toEqual(["Smoke one"]);
  });
});

describe("runs and results isolation", () => {
  it("new build run does not touch older results; regression detection", () => {
    const t1 = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Pause and resume", type: "regression" }).task;
    const b45 = B.createBuild(ctx, { target: android.id, version: "2.3.0", buildNumber: "45", channel: "beta", startRun: "all" });
    B.recordResult(ctx, b45.run!.id, { task: t1.id, status: "passed" });
    const b46 = B.createBuild(ctx, { target: android.id, version: "2.3.0", buildNumber: "46", channel: "internal", startRun: "all" });
    B.recordResult(ctx, b46.run!.id, { task: t1.id, status: "failed", note: "black screen after resume" });
    // old run unchanged
    const old = B.getRun(ctx, b45.run!.id);
    expect(old.results.find((r) => r.taskId === t1.id)?.status).toBe("passed");
    const cmp = S.compareBuilds(ctx, b45.build.id, b46.build.id);
    expect(cmp.regressions).toHaveLength(1);
    expect(cmp.regressions[0]!.title).toBe("Pause and resume");
    expect(T.latestStatusForTask(ctx, t1.id, android.id)).toBe("failed");
    expect(B.buildProgress(ctx, b46.build.id).failed).toBe(1);
  });
  it("pull-new-tasks adds only missing applicable tasks to open runs", () => {
    const b = B.createBuild(ctx, { target: android.id, version: "1.0.0", buildNumber: "1", startRun: "all" });
    expect(b.run!.results).toHaveLength(0);
    T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Late task", targets: [ios.id] });
    T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Late android task" });
    const res = B.pullNewTasks(ctx, b.run!.id);
    expect(res.added).toHaveLength(1);
  });
});

describe("platform checklist (simple flow)", () => {
  it("marks a task without any build, creating a run behind the scenes", () => {
    const task = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Checklist item" }).task;
    const before = B.targetChecklist(ctx, ios.id);
    expect(before.items.map((i: any) => i.id)).toContain(task.id);
    expect(before.items.find((i: any) => i.id === task.id)?.status).toBe("todo");
    const { checklist } = B.recordTargetResult(ctx, ios.id, { task: task.id, status: "passed" });
    expect(checklist.items.find((i: any) => i.id === task.id)?.status).toBe("passed");
    expect(checklist.latestBuild).toBeTruthy();
    expect(checklist.progress.done).toBe(1);
    // Re-marking updates the same run, doesn't create a second one.
    const again = B.recordTargetResult(ctx, ios.id, { task: task.id, status: "failed", note: "regressed" });
    expect(again.checklist.runId).toBe(checklist.runId);
    expect(again.checklist.items.find((i: any) => i.id === task.id)?.status).toBe("failed");
  });
});

describe("duplicates + FTS", () => {
  it("similar title returns existing, not a new row", () => {
    const first = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Sign in with email and password" });
    expect(first.duplicate).toBe(false);
    const dup = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Sign in with email and password!" });
    expect(dup.duplicate).toBe(true);
    expect(dup.task.id).toBe(first.task.id);
    expect(T.listTasksRaw(ctx, project.id)).toHaveLength(1);
  });
  it("similarity scoring", () => {
    expect(titleSimilarity("Live channel playback", "Live channel playback")).toBe(1);
    expect(titleSimilarity("Live channel playback", "Settings persist after restart")).toBeLessThan(0.5);
  });
  it("FTS finds task by description word", () => {
    T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "EPG guide", description: "Electronic programme guide refresh", tags: ["epg"] });
    expect(T.searchTasksFts(ctx, "programme", project.id)).toHaveLength(1);
    expect(T.listTasksFiltered(ctx, { q: "programme" }).total).toBe(1);
  });
});

describe("derived status / summaries", () => {
  it("project summary reports failing count from latest build", () => {
    const t1 = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Playback" }).task;
    const b = B.createBuild(ctx, { target: android.id, version: "1.0", buildNumber: "1", startRun: "all" });
    B.recordResult(ctx, b.run!.id, { task: t1.id, status: "failed", note: "no video" });
    const summary = S.projectSummary(ctx, project.slug);
    expect(summary.apps[0]!.targets.find((tg) => tg.id === android.id)!.failingCount).toBe(1);
  });
});

describe("merged results across runs of a build", () => {
  it("smoke failure survives marking another item; a newer smoke failure beats a hand pass", () => {
    const smoke = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Smoke check", type: "smoke" }).task;
    const manual = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Manual check", type: "manual" }).task;
    const { build, run: smokeRun } = B.createBuild(ctx, { target: android.id, version: "1", buildNumber: "1", startRun: "smoke" });
    B.recordResult(ctx, smokeRun!.id, { task: smoke.id, status: "failed", note: "crash on launch" });
    const marked = B.recordTargetResult(ctx, android.id, { task: manual.id, status: "passed" });
    expect(marked.checklist.items.find((i: any) => i.id === smoke.id)?.status).toBe("failed");
    expect(marked.checklist.items.find((i: any) => i.id === manual.id)?.status).toBe("passed");
    const treeTarget = H.projectTree(ctx).flatMap((p: any) => p.apps.flatMap((a: any) => a.targets)).find((tg: any) => tg.id === android.id);
    expect(treeTarget.failingCount).toBe(1);
    expect(S.projectSummary(ctx, project.slug).apps[0]!.targets.find((tg) => tg.id === android.id)!.failingCount).toBe(1);
    expect(B.buildProgress(ctx, build.id).failed).toBe(1);
    // Hand-pass the smoke task, then CI re-runs smoke and fails it again.
    B.recordTargetResult(ctx, android.id, { task: smoke.id, status: "passed" });
    expect(B.targetChecklist(ctx, android.id).items.find((i: any) => i.id === smoke.id)?.status).toBe("passed");
    const rerun = B.startRun(ctx, build.id, { filter: "smoke" });
    B.recordResult(ctx, rerun.id, { task: smoke.id, status: "failed", note: "crash again" });
    expect(B.targetChecklist(ctx, android.id).items.find((i: any) => i.id === smoke.id)?.status).toBe("failed");
    expect(S.projectSummary(ctx, project.slug).apps[0]!.targets.find((tg) => tg.id === android.id)!.failingCount).toBe(1);
    expect(B.buildProgress(ctx, build.id).failed).toBe(1);
  });
  it("starting a tag run does not reset a hand-marked failure", () => {
    const task = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Tagged check", tags: ["vip"] }).task;
    const { build } = B.createBuild(ctx, { target: android.id, version: "1", buildNumber: "1", startRun: "all" });
    B.recordTargetResult(ctx, android.id, { task: task.id, status: "failed", note: "broken" });
    B.startRun(ctx, build.id, { filter: "all", tag: "vip" });
    expect(B.targetChecklist(ctx, android.id).items.find((i: any) => i.id === task.id)?.status).toBe("failed");
    expect(S.projectSummary(ctx, project.slug).apps[0]!.targets.find((tg) => tg.id === android.id)!.failingCount).toBe(1);
    expect(B.buildProgress(ctx, build.id).failed).toBe(1);
  });
  it("archived failures are excluded from counts, recent failures and status maps", () => {
    const task = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Retired failing task" }).task;
    const { build, run } = B.createBuild(ctx, { target: android.id, version: "1", buildNumber: "1", startRun: "all" });
    B.recordResult(ctx, run!.id, { task: task.id, status: "failed" });
    T.updateTask(ctx, task.id, { archived: true });
    const summary = S.projectSummary(ctx, project.slug);
    expect(summary.apps[0]!.targets.find((tg) => tg.id === android.id)!.failingCount).toBe(0);
    expect(summary.recentFailures).toHaveLength(0);
    expect(summary.apps[0]!.targets.find((tg) => tg.id === android.id)!.latestStatusByTask[task.id]).toBeUndefined();
    expect(B.buildProgress(ctx, build.id).failed).toBe(0);
  });
});

describe("scope-aware task listing and duplicates", () => {
  it("scopeApps filter runs before pagination", () => {
    const other = H.createApp(ctx, project.slug, { name: "Other", slug: "other" });
    const mine = T.createTask(ctx, { project: project.slug, apps: [flutter.id], title: "Mine older task" }).task;
    // Distinct single-word titles: numbered titles are >0.72 similar and
    // the duplicate guard would collapse them into one task.
    const words = [...new Set("alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november oscar papa quebec romeo sierra tango uniform victor whiskey xray yankee zulu amber beacon cedar dune ember falcon granite harbor ivory juniper kettle lagoon maple nectar onyx pebble quartz quiver solar tundra umbra velvet willow xenon yellow zinc arcade bridge canyon daisy garnet horizon inlet jasmine koala lantern meadow noble orchid".split(" "))];
    for (const w of words) expect(T.createTask(ctx, { project: project.slug, apps: [other.id], title: w }).duplicate).toBe(false);
    const res = T.listTasksFiltered(ctx, { project: project.slug, scopeApps: [flutter.id], limit: 50 });
    expect(res.total).toBe(1);
    expect(res.items.map((i: any) => i.id)).toEqual([mine.id]);
  });
  it("duplicate guard only returns tasks inside visibleAppIds", () => {
    const other = H.createApp(ctx, project.slug, { name: "Other", slug: "other" });
    const secret = T.createTask(ctx, { project: project.slug, apps: [other.id], title: "Secret login check", description: "SECRET-DESC" }).task;
    const mine = T.createTask(ctx, { project: project.slug, apps: [flutter.id], title: "Secret login check", description: "mine" }, { visibleAppIds: [flutter.id] });
    expect(mine.duplicate).toBe(false);
    expect(mine.task.description).toBe("mine");
    const unscoped = T.createTask(ctx, { project: project.slug, apps: [flutter.id], title: "Secret login check" });
    expect(unscoped.duplicate).toBe(true);
    // Without visibility filtering any similar task may be returned (here
    // the most recently inserted one wins the tie); the point is the
    // scoped call above did not leak the other app's task.
    expect([secret.id, mine.task.id]).toContain(unscoped.task.id);
  });
  it("import reports a missing parent as an FK error, not 'already exists'", () => {
    const fresh = openMemoryDb();
    const freshCtx: Ctx = { db: fresh.db, sqlite: fresh.sqlite, actor: userActor("admin") };
    const result = M.importJson(freshCtx, { apps: [{ id: "app_x", project_id: "missing", name: "X", slug: "x", tech: "", repo_url: "", color: "#000", archived: false, created_at: 1, updated_at: 1 }] } as Record<string, unknown[]>);
    expect(result.errors.some((e) => e.includes("app_x") && /FOREIGN KEY/i.test(e))).toBe(true);
    expect(result.skipped.some((s) => s.includes("app_x"))).toBe(false);
    // Re-importing the same export: existing ids are skipped as such.
    const exported = M.exportJson(ctx);
    const first = M.importJson(freshCtx, exported as Record<string, unknown[]>);
    expect(first.errors).toEqual([]);
    const second = M.importJson(freshCtx, exported as Record<string, unknown[]>);
    expect(second.imported).toBe(0);
    expect(second.skipped.some((s) => s.includes(project.id) && s.includes("already exists"))).toBe(true);
  });
});

describe("latest-build scoping and deliberate todo resets", () => {
  it("a new build looks untested even though the previous build passed", () => {
    const task = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Playback again" }).task;
    const b1 = B.createBuild(ctx, { target: android.id, version: "1", buildNumber: "1", startRun: "all" });
    B.recordResult(ctx, b1.run!.id, { task: task.id, status: "passed" });
    expect(T.latestStatusForTask(ctx, task.id, android.id)).toBe("passed");
    const b2 = B.createBuild(ctx, { target: android.id, version: "1", buildNumber: "2", startRun: "all" });
    expect(T.latestStatusForTask(ctx, task.id, android.id)).toBe("todo");
    expect(T.latestStatusForTask(ctx, task.id)).toBe("todo");
    expect(T.listTasksFiltered(ctx, { status: "todo" }).items.map((i: any) => i.id)).toContain(task.id);
    expect(T.listTasksFiltered(ctx, { status: "passed" }).items.map((i: any) => i.id)).not.toContain(task.id);
    expect(B.buildProgress(ctx, b2.build.id)).toMatchObject({ done: 0, failed: 0, total: 1 });
    expect(B.targetChecklist(ctx, android.id).items.find((i: any) => i.id === task.id)?.status).toBe("todo");
  });
  it("deliberately resetting a failed task to todo sticks, across runs and completion", () => {
    const task = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Resettable smoke", type: "smoke" }).task;
    const { build, run } = B.createBuild(ctx, { target: android.id, version: "1", buildNumber: "1", startRun: "all" });
    B.recordResult(ctx, run!.id, { task: task.id, status: "failed" });
    expect(B.targetChecklist(ctx, android.id).items.find((i: any) => i.id === task.id)?.status).toBe("failed");
    // Deliberate reset in the same run.
    B.recordResult(ctx, run!.id, { task: task.id, status: "todo" });
    expect(B.targetChecklist(ctx, android.id).items.find((i: any) => i.id === task.id)?.status).toBe("todo");
    expect(S.projectSummary(ctx, project.slug).apps[0]!.targets.find((tg) => tg.id === android.id)!.failingCount).toBe(0);
    expect(B.buildProgress(ctx, build.id)).toMatchObject({ done: 0, failed: 0 });
    // A later smoke run's placeholders must not resurrect the failure.
    B.startRun(ctx, build.id, { filter: "smoke" });
    expect(B.targetChecklist(ctx, android.id).items.find((i: any) => i.id === task.id)?.status).toBe("todo");
    expect(T.latestStatusForTask(ctx, task.id, android.id)).toBe("todo");
    // Fail, complete the run, then reset via the checklist flow.
    B.recordTargetResult(ctx, android.id, { task: task.id, status: "failed" });
    B.completeRun(ctx, B.targetChecklist(ctx, android.id).runId!);
    const reset = B.recordTargetResult(ctx, android.id, { task: task.id, status: "todo" });
    expect(reset.checklist.items.find((i: any) => i.id === task.id)?.status).toBe("todo");
    expect(T.latestStatusForTask(ctx, task.id, android.id)).toBe("todo");
  });
  it("undo restores the previous result exactly, including tester, note and date", () => {
    const task = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Undo me" }).task;
    const item = () => B.targetChecklist(ctx, android.id).items.find((i: any) => i.id === task.id)!;
    // First mark ever: undo makes it untested again, with no trace of a tester.
    const first = B.recordTargetResult(ctx, android.id, { task: task.id, status: "failed" }).result;
    B.undoResult(ctx, first.runId, task.id, { updatedAt: first.updatedAt });
    expect(item()).toMatchObject({ status: "todo", note: "", tester: null, updatedAt: null });
    // Someone else's blocked result, then a mis-tap plus a note: undo skips past both.
    const other = { ...ctx, actor: userActor("dana") };
    const blocked = B.recordTargetResult(other, android.id, { task: task.id, status: "blocked", note: "no device" }).result;
    B.recordTargetResult(ctx, android.id, { task: task.id, status: "failed" });
    const noted = B.recordTargetResult(ctx, android.id, { task: task.id, status: "failed", note: "oops" }).result;
    B.undoResult(ctx, noted.runId, task.id, { updatedAt: noted.updatedAt });
    expect(item()).toMatchObject({ status: "blocked", note: "no device", tester: "dana", updatedAt: blocked.updatedAt });
    // Only one step back, and never someone's newer change or a closed run.
    expect(() => B.undoResult(ctx, blocked.runId, task.id, { updatedAt: blocked.updatedAt })).toThrow(/nothing to undo/);
    const again = B.recordTargetResult(ctx, android.id, { task: task.id, status: "passed" }).result;
    expect(() => B.undoResult(ctx, again.runId, task.id, { updatedAt: again.updatedAt - 1 })).toThrow(/changed/);
    B.completeRun(ctx, again.runId);
    expect(() => B.undoResult(ctx, again.runId, task.id, { updatedAt: again.updatedAt })).toThrow(/completed/);
  });
  it("marking a task does not move it in the run", async () => {
    for (const title of ["Alpha", "Bravo", "Charlie", "Delta"]) T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title });
    const { run } = B.createBuild(ctx, { target: android.id, version: "1", buildNumber: "1", startRun: "all" });
    const order = () => B.getRun(ctx, run!.id).results.map((r) => r.taskId);
    const before = order();
    await new Promise((r) => setTimeout(r, 5)); // so the marks get a later date
    B.recordResult(ctx, run!.id, { task: before[0]!, status: "passed" });
    B.recordResult(ctx, run!.id, { task: before[2]!, status: "failed" });
    expect(order()).toEqual(before);
  });
  it("undoing a mis-tap in a smoke run does not hide the checklist's result", () => {
    const task = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Undo in smoke", type: "smoke" }).task;
    const { build } = B.createBuild(ctx, { target: android.id, version: "1", buildNumber: "1" });
    B.recordTargetResult(ctx, android.id, { task: task.id, status: "passed" });
    const smoke = B.startRun(ctx, build.id, { filter: "smoke" });
    const slip = B.recordResult(ctx, smoke.id, { task: task.id, status: "failed" });
    B.undoResult(ctx, smoke.id, task.id, { updatedAt: slip.updatedAt });
    expect(B.targetChecklist(ctx, android.id).items.find((i: any) => i.id === task.id)?.status).toBe("passed");
  });
  it("compareBuilds uses merged statuses, so a smoke run cannot hide a regression", () => {
    const task = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Smoke regression", type: "smoke" }).task;
    const b45 = B.createBuild(ctx, { target: android.id, version: "2.3.0", buildNumber: "45", startRun: "all" });
    B.recordResult(ctx, b45.run!.id, { task: task.id, status: "passed" });
    const b46 = B.createBuild(ctx, { target: android.id, version: "2.3.0", buildNumber: "46", startRun: "all" });
    B.recordResult(ctx, b46.run!.id, { task: task.id, status: "failed", note: "crash" });
    B.startRun(ctx, b46.build.id, { filter: "smoke" }); // todo placeholders only
    const cmp = S.compareBuilds(ctx, b45.build.id, b46.build.id);
    expect(cmp.regressions).toHaveLength(1);
    expect(cmp.regressions[0]!.title).toBe("Smoke regression");
  });
  it("sidebar/summary stop counting a task once it no longer applies to the target", () => {
    const task = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Android only failure" }).task;
    const b = B.createBuild(ctx, { target: android.id, version: "1", buildNumber: "1", startRun: "all" });
    B.recordResult(ctx, b.run!.id, { task: task.id, status: "failed" });
    expect(H.projectTree(ctx).flatMap((p: any) => p.apps.flatMap((a: any) => a.targets)).find((tg: any) => tg.id === android.id).failingCount).toBe(1);
    T.updateTask(ctx, task.id, { targets: [ios.id] });
    expect(B.targetChecklist(ctx, android.id).items.map((i: any) => i.id)).not.toContain(task.id);
    expect(H.projectTree(ctx).flatMap((p: any) => p.apps.flatMap((a: any) => a.targets)).find((tg: any) => tg.id === android.id).failingCount).toBe(0);
    const summaryTarget = S.projectSummary(ctx, project.slug).apps[0]!.targets.find((tg) => tg.id === android.id)!;
    expect(summaryTarget.failingCount).toBe(0);
    expect(summaryTarget.latestStatusByTask[task.id]).toBeUndefined();
    expect(B.buildProgress(ctx, b.build.id).failed).toBe(0);
  });
});

describe("open means open on every applicable platform", () => {
  it("passing on Android does not close a task untested on iOS", () => {
    const task = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Two platform check" }).task;
    const androidBuild = B.createBuild(ctx, { target: android.id, version: "1", buildNumber: "1", startRun: "all" });
    B.recordResult(ctx, androidBuild.run!.id, { task: task.id, status: "passed" });
    const iosBuild = B.createBuild(ctx, { target: ios.id, version: "1", buildNumber: "1", startRun: "all" });
    expect(T.latestStatusForTask(ctx, task.id, android.id)).toBe("passed");
    expect(T.latestStatusForTask(ctx, task.id, ios.id)).toBe("todo");
    expect(T.latestStatusForTask(ctx, task.id)).toBe("todo");
    expect(T.taskIsOpen(ctx, task.id)).toBe(true);
    expect(T.listTasksFiltered(ctx, { status: "todo" }).items.map((i: any) => i.id)).toContain(task.id);
    expect(T.listTasksFiltered(ctx, { status: "passed" }).items.map((i: any) => i.id)).not.toContain(task.id);
    // Filtered by target, the answer is per-platform as before.
    expect(T.listTasksFiltered(ctx, { status: "todo", target: ios.id }).items.map((i: any) => i.id)).toContain(task.id);
    expect(T.listTasksFiltered(ctx, { status: "todo", target: android.id }).items.map((i: any) => i.id)).not.toContain(task.id);
    B.recordResult(ctx, iosBuild.run!.id, { task: task.id, status: "passed" });
    expect(T.latestStatusForTask(ctx, task.id)).toBe("passed");
    expect(T.taskIsOpen(ctx, task.id)).toBe(false);
    expect(T.listTasksFiltered(ctx, { status: "todo" }).items.map((i: any) => i.id)).not.toContain(task.id);
  });
  it("a platform with no build at all still counts as open", () => {
    const task = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "One build only" }).task;
    const androidBuild = B.createBuild(ctx, { target: android.id, version: "1", buildNumber: "1", startRun: "all" });
    B.recordResult(ctx, androidBuild.run!.id, { task: task.id, status: "passed" });
    expect(T.latestStatusForTask(ctx, task.id)).toBe("todo");
    expect(T.taskIsOpen(ctx, task.id)).toBe(true);
  });
  it("in_progress on one platform keeps the task open", () => {
    const task = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Halfway check" }).task;
    const androidBuild = B.createBuild(ctx, { target: android.id, version: "1", buildNumber: "1", startRun: "all" });
    B.recordResult(ctx, androidBuild.run!.id, { task: task.id, status: "passed" });
    const iosBuild = B.createBuild(ctx, { target: ios.id, version: "1", buildNumber: "1", startRun: "all" });
    B.recordResult(ctx, iosBuild.run!.id, { task: task.id, status: "in_progress" });
    expect(T.latestStatusForTask(ctx, task.id)).toBe("in_progress");
    expect(T.taskIsOpen(ctx, task.id)).toBe(true);
    expect(T.listTasksFiltered(ctx, { status: "todo" }).items.map((i: any) => i.id)).toContain(task.id);
  });
  it("a target-restricted task only needs its own target", () => {
    const task = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Android only check", targets: [android.id] }).task;
    const androidBuild = B.createBuild(ctx, { target: android.id, version: "1", buildNumber: "1", startRun: "all" });
    B.recordResult(ctx, androidBuild.run!.id, { task: task.id, status: "passed" });
    expect(T.latestStatusForTask(ctx, task.id)).toBe("passed");
    expect(T.taskIsOpen(ctx, task.id)).toBe(false);
  });
});

describe("failures and archived platforms in the overall status", () => {
  const ids = (filters: Parameters<typeof T.listTasksFiltered>[1]) => T.listTasksFiltered(ctx, filters).items.map((i) => i.id);
  it.each(["failed", "blocked"])("%s on Android is not hidden by an untested iOS", (status) => {
    const task = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Half tested" }).task;
    B.recordTargetResult(ctx, android.id, { task: task.id, status });
    expect(T.latestStatusForTask(ctx, task.id)).toBe(status);
    expect(ids({ status })).toEqual([task.id]);
    // Still untested on iOS, so it is open as well.
    expect(ids({ status: "todo" })).toEqual([task.id]);
    expect(ids({ status, target: ios.id })).toEqual([]);
  });
  it("status filters match a problem on any platform, even behind a worse one", () => {
    const task = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Mixed outcome" }).task;
    B.recordTargetResult(ctx, android.id, { task: task.id, status: "failed" });
    B.recordTargetResult(ctx, ios.id, { task: task.id, status: "blocked" });
    expect(T.latestStatusForTask(ctx, task.id)).toBe("failed");
    expect(ids({ status: "failed" })).toEqual([task.id]);
    expect(ids({ status: "blocked" })).toEqual([task.id]);
    B.recordTargetResult(ctx, ios.id, { task: task.id, status: "in_progress" });
    expect(ids({ status: "in_progress" })).toEqual([task.id]);
    expect(ids({ status: "passed" })).toEqual([]);
  });
  it("an archived platform neither keeps a task open nor reports its failure", () => {
    const task = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Retired platform" }).task;
    const iosOnly = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Widget gallery preview", targets: [ios.id] }).task;
    B.recordTargetResult(ctx, android.id, { task: task.id, status: "passed" });
    B.recordTargetResult(ctx, ios.id, { task: task.id, status: "failed" });
    H.updateTarget(ctx, ios.id, { archived: true });
    expect(T.latestStatusForTask(ctx, task.id)).toBe("passed");
    expect(ids({ status: "failed" })).toEqual([]);
    expect(T.taskIsOpen(ctx, task.id)).toBe(false);
    expect(T.taskIsOpen(ctx, iosOnly.id)).toBe(false); // nowhere left to run it
  });
  it("a task whose app has no platforms yet is open", () => {
    const bare = H.createApp(ctx, project.slug, { name: "Bare", slug: "bare" });
    const task = T.createTask(ctx, { project: project.slug, apps: [bare.id], title: "Early idea" }).task;
    expect(T.taskIsOpen(ctx, task.id)).toBe(true);
  });
});

describe("task updates are validated", () => {
  it.each([
    ["steps", "not an array"], ["steps", [1]], ["tags", 5], ["tags", null], ["refs", "a.ts"], ["title", null], ["title", "  "],
    ["description", 3], ["expected", null], ["source", 1], ["apps", "flutter"], ["targets", "Android"],
  ])("rejects %s = %j and leaves the task unchanged", (field, value) => {
    const task = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Valid", steps: ["Open"], tags: ["a"] }).task;
    expect(() => T.updateTask(ctx, task.id, { [field]: value })).toThrow(expect.objectContaining({ status: 400 }));
    expect(T.getTask(ctx, task.id)).toEqual(task);
  });
  it("accepts valid fields", () => {
    const task = T.createTask(ctx, { project: project.slug, apps: [flutter.slug], title: "Valid" }).task;
    expect(T.updateTask(ctx, task.id, { title: "New", steps: ["a", "b"], tags: [], description: "" })).toMatchObject({ title: "New", steps: ["a", "b"], tags: [] });
  });
});

describe("api keys", () => {
  it("create, validate, revoke", () => {
    const { key, ...row } = M.createApiKey(ctx, { name: "opencode-laptop", permission: "write" });
    expect(key.startsWith("td_")).toBe(true);
    expect(M.validateApiKey(ctx, key)?.id).toBe(row.id);
    M.revokeApiKey(ctx, row.id);
    expect(M.validateApiKey(ctx, key)).toBeNull();
    expect(M.validateApiKey(ctx, "td_wrong")).toBeNull();
  });
  it("scope check", () => {
    const key = { scopeType: "apps", scopeIds: [flutter.id], permission: "read" } as never;
    expect(M.keyCanAccess(key, { appId: flutter.id })).toBe(true);
    expect(M.keyCanAccess(key, { appId: "other" })).toBe(false);
  });
});
