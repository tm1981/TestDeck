import { and, eq } from "drizzle-orm";
import { newId } from "../db/client.js";
import * as t from "../db/schema.js";
import { AppError, conflict, notFound, slugify, uniqueSlug } from "../utils.js";
import { appsOfProject, latestNonTodoResultsForBuild, recordActivity, resolveApp, resolveProject, targetsOfApp, taskAppliesToTarget, toCamelBuild, type Ctx } from "./common.js";

// Projects
export function listProjects(ctx: Ctx) {
  return ctx.db.select().from(t.projects).all();
}
export function getProject(ctx: Ctx, ref: string) {
  const p = resolveProject(ctx, ref); if (!p) throw notFound("Project");
  return p;
}
export function createProject(ctx: Ctx, input: { name: string; slug?: string; description?: string; color?: string; icon?: string }) {
  const taken = new Set(listProjects(ctx).map((p) => p.slug));
  const slug = uniqueSlug(input.slug ?? slugify(input.name), taken);
  const row = ctx.db.insert(t.projects).values({ id: newId("prj"), name: input.name, slug, description: input.description ?? "", color: input.color ?? "#6366f1", icon: input.icon ?? "📁" }).returning().get();
  recordActivity(ctx, "project", row.id, "create", row.name);
  return row;
}
/** Translate SQLite unique-constraint failures (e.g. slug rename) into 409s. */
function updateGuarded(run: () => void, what: string) {
  try { run(); } catch (e: any) {
    if (e?.code === "SQLITE_CONSTRAINT_UNIQUE" || /UNIQUE constraint failed/i.test(e?.message ?? "")) throw conflict(`${what} already exists`);
    throw e;
  }
}

export function updateProject(ctx: Ctx, ref: string, patch: Record<string, unknown>) {
  const p = getProject(ctx, ref);
  updateGuarded(() => ctx.db.update(t.projects).set({ ...patch, updatedAt: Date.now() }).where(eq(t.projects.id, p.id)).run(), "Project slug");
  recordActivity(ctx, "project", p.id, "update", JSON.stringify(patch));
  return getProject(ctx, p.id);
}
export function deleteProject(ctx: Ctx, ref: string) {
  const p = getProject(ctx, ref);
  ctx.db.delete(t.projects).where(eq(t.projects.id, p.id)).run();
  recordActivity(ctx, "project", p.id, "delete", p.name);
  return { ok: true };
}

// Apps
export function listApps(ctx: Ctx, projectRef?: string) {
  if (!projectRef) return ctx.db.select().from(t.apps).all();
  const p = resolveProject(ctx, projectRef); if (!p) throw notFound("Project");
  return appsOfProject(ctx, p.id);
}
export function getApp(ctx: Ctx, ref: string, projectRef?: string) {
  const a = resolveApp(ctx, ref, projectRef ? resolveProject(ctx, projectRef)?.id : undefined);
  if (!a) throw notFound("App"); return a;
}
export function createApp(ctx: Ctx, projectRef: string, input: { name: string; slug?: string; tech?: string; repoUrl?: string; color?: string }) {
  const p = getProject(ctx, projectRef);
  const taken = new Set(appsOfProject(ctx, p.id).map((a) => a.slug));
  const slug = uniqueSlug(input.slug ?? slugify(input.name), taken);
  const row = ctx.db.insert(t.apps).values({ id: newId("app"), projectId: p.id, name: input.name, slug, tech: input.tech ?? "", repoUrl: input.repoUrl ?? "", color: input.color ?? "#0ea5e9" }).returning().get();
  recordActivity(ctx, "app", row.id, "create", row.name);
  return row;
}
export function updateApp(ctx: Ctx, ref: string, patch: Record<string, unknown>) {
  const a = getApp(ctx, ref);
  updateGuarded(() => ctx.db.update(t.apps).set({ ...patch, updatedAt: Date.now() }).where(eq(t.apps.id, a.id)).run(), "App slug");
  recordActivity(ctx, "app", a.id, "update", JSON.stringify(patch));
  return getApp(ctx, a.id);
}
export function deleteApp(ctx: Ctx, ref: string) {
  const a = getApp(ctx, ref); ctx.db.delete(t.apps).where(eq(t.apps.id, a.id)).run(); return { ok: true };
}

// App versions
export function listVersions(ctx: Ctx, appRef: string) {
  const a = getApp(ctx, appRef);
  return ctx.db.select().from(t.appVersions).where(eq(t.appVersions.appId, a.id)).all();
}
export function createVersion(ctx: Ctx, appRef: string, input: { name: string; status?: string; targetDate?: number | null; notes?: string }) {
  const a = getApp(ctx, appRef);
  if (listVersions(ctx, a.id).some((v) => v.name === input.name)) throw conflict(`Version ${input.name} already exists for this app`);
  const row = ctx.db.insert(t.appVersions).values({ id: newId("ver"), appId: a.id, name: input.name, status: input.status ?? "planned", targetDate: input.targetDate ?? null, notes: input.notes ?? "" }).returning().get();
  recordActivity(ctx, "app_version", row.id, "create", row.name);
  return row;
}
export function getVersion(ctx: Ctx, ref: string) {
  const v = ctx.db.select().from(t.appVersions).where(eq(t.appVersions.id, ref)).get();
  if (!v) throw notFound("App version"); return v;
}
export function updateVersion(ctx: Ctx, ref: string, patch: Record<string, unknown>) {
  const v = getVersion(ctx, ref);
  updateGuarded(() => ctx.db.update(t.appVersions).set({ ...patch, updatedAt: Date.now() }).where(eq(t.appVersions.id, v.id)).run(), "Version name");
  return getVersion(ctx, v.id);
}

// Targets
export function listTargets(ctx: Ctx, appRef?: string) {
  if (!appRef) return ctx.db.select().from(t.targets).all();
  return targetsOfApp(ctx, getApp(ctx, appRef).id);
}
export function getTarget(ctx: Ctx, ref: string) {
  // Id only: display names and platforms repeat across apps, so falling
  // back to "first match" could read or mutate the wrong target.
  const row = ctx.db.select().from(t.targets).where(eq(t.targets.id, ref)).get();
  if (!row) throw notFound("Target"); return row;
}
export function createTarget(ctx: Ctx, appRef: string, input: { platform: string; displayName: string; distributionNotes?: string }) {
  const a = getApp(ctx, appRef);
  if (targetsOfApp(ctx, a.id).some((x) => x.platform === input.platform)) throw conflict(`Target ${input.platform} already exists for this app`);
  const row = ctx.db.insert(t.targets).values({ id: newId("tgt"), appId: a.id, platform: input.platform, displayName: input.displayName, distributionNotes: input.distributionNotes ?? "" }).returning().get();
  recordActivity(ctx, "target", row.id, "create", row.displayName);
  return row;
}
export function updateTarget(ctx: Ctx, ref: string, patch: Record<string, unknown>) {
  const tg = getTarget(ctx, ref);
  updateGuarded(() => ctx.db.update(t.targets).set({ ...patch, updatedAt: Date.now() }).where(eq(t.targets.id, tg.id)).run(), "Target platform");
  return getTarget(ctx, tg.id);
}
export function deleteTarget(ctx: Ctx, ref: string) {
  const tg = getTarget(ctx, ref); ctx.db.delete(t.targets).where(eq(t.targets.id, tg.id)).run(); return { ok: true };
}

export function projectTree(ctx: Ctx) {
  return listProjects(ctx).filter((p) => !p.archived).map((project) => ({
    ...project,
    apps: appsOfProject(ctx, project.id).filter((a) => !a.archived).map((app) => ({
      ...app,
      targets: targetsOfApp(ctx, app.id).filter((tg) => !tg.archived).map((tg) => ({
        ...tg, latestBuild: latestBuildRow(ctx, tg.id), failingCount: failingCountForTarget(ctx, tg.id),
      })),
    })),
  }));
}
function latestBuildRow(ctx: Ctx, targetId: string) {
  const r = ctx.sqlite.prepare("SELECT * FROM builds WHERE target_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(targetId) as Record<string, unknown> | undefined;
  return r ? toCamelBuild(r) : null;
}
function failingCountForTarget(ctx: Ctx, targetId: string): number {
  // Same merged definition as the checklist: latest real result per task
  // across all runs of the latest build, archived and no-longer-applicable
  // tasks excluded (restricting a task away drops it from this count).
  const build = ctx.sqlite.prepare("SELECT id FROM builds WHERE target_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(targetId) as { id: string } | undefined;
  if (!build) return 0;
  let count = 0;
  for (const r of latestNonTodoResultsForBuild(ctx, build.id).values()) {
    if (r.status !== "failed") continue;
    if (ctx.db.select().from(t.tasks).where(eq(t.tasks.id, r.taskId)).get()?.archived) continue;
    if (!taskAppliesToTarget(ctx, r.taskId, targetId)) continue;
    count++;
  }
  return count;
}
export { AppError };
