import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { newId } from "../db/client.js";
import * as t from "../db/schema.js";
import { AppError, notFound } from "../utils.js";
import { recordActivity, resolveApp, resolveProject, type Ctx } from "./common.js";

export function addComment(ctx: Ctx, entityType: "task" | "result" | "run" | "build", entityId: string, body: string) {
  const exists =
    entityType === "task" ? ctx.db.select().from(t.tasks).where(eq(t.tasks.id, entityId)).get() :
    entityType === "result" ? ctx.db.select().from(t.results).where(eq(t.results.id, entityId)).get() :
    entityType === "run" ? ctx.db.select().from(t.testRuns).where(eq(t.testRuns.id, entityId)).get() :
    ctx.db.select().from(t.builds).where(eq(t.builds.id, entityId)).get();
  if (!exists) throw notFound(entityType === "run" ? "Test run" : entityType === "task" ? "Task" : entityType === "result" ? "Result" : "Build");
  const row = ctx.db.insert(t.comments).values({ id: newId("cmt"), entityType, entityId, author: ctx.actor.name, body }).returning().get();
  recordActivity(ctx, entityType, entityId, "comment", body.slice(0, 120));
  return row;
}
export function listComments(ctx: Ctx, entityType: string, entityId: string) {
  return ctx.db.select().from(t.comments).all().filter((c) => c.entityType === entityType && c.entityId === entityId).sort((a, b) => a.createdAt - b.createdAt);
}
export function listActivity(ctx: Ctx, entityType?: string, entityId?: string, limit = 100) {
  return ctx.db.select().from(t.activityLog).all()
    .filter((a) => (!entityType || a.entityType === entityType) && (!entityId || a.entityId === entityId))
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
}

export const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");
export function createApiKey(ctx: Ctx, input: { name: string; scopeType?: string; scopeIds?: string[]; permission?: string }) {
  const scopeType = input.scopeType ?? "all";
  const scopeIds = input.scopeIds ?? [];
  if (!["all", "projects", "apps"].includes(scopeType)) throw new AppError("BAD_SCOPE", "scopeType must be all|projects|apps", 400);
  if (!["read", "write"].includes(input.permission ?? "read")) throw new AppError("BAD_PERMISSION", "permission must be read|write", 400);
  // A scoped key with no ids can never access anything — refuse to mint one.
  if (scopeType !== "all" && !scopeIds.length) throw new AppError("BAD_SCOPE", `scopeType '${scopeType}' requires at least one scopeId`, 400);
  const key = `td_${randomBytes(24).toString("hex")}`;
  const row = ctx.db.insert(t.apiKeys).values({
    id: newId("key"), name: input.name, keyHash: hashKey(key), prefix: key.slice(0, 7),
    scopeType, scopeIds, permission: input.permission ?? "read",
  }).returning().get();
  const { keyHash: _h, ...safe } = row;
  return { ...safe, key }; // key shown once; hash never leaves the server
}
export function listApiKeys(ctx: Ctx) {
  return ctx.db.select().from(t.apiKeys).all()
    .map(({ keyHash: _h, ...rest }) => rest)
    .sort((a, b) => b.createdAt - a.createdAt);
}
export function revokeApiKey(ctx: Ctx, ref: string) {
  const k = ctx.db.select().from(t.apiKeys).where(eq(t.apiKeys.id, ref)).get();
  if (!k) throw notFound("API key");
  ctx.db.update(t.apiKeys).set({ revoked: true }).where(eq(t.apiKeys.id, k.id)).run();
  return { ok: true };
}
export function touchApiKey(ctx: Ctx, id: string) {
  ctx.db.update(t.apiKeys).set({ lastUsedAt: Date.now() }).where(eq(t.apiKeys.id, id)).run();
}
export function validateApiKey(ctx: Ctx, raw: string) {
  const row = ctx.db.select().from(t.apiKeys).where(eq(t.apiKeys.keyHash, hashKey(raw))).get();
  if (!row || row.revoked) return null;
  return row;
}
/** Scope check: entity identified by projectId/appId. Returns true if allowed. */
export function keyCanAccess(key: typeof t.apiKeys.$inferSelect, entity: { projectId?: string; appId?: string }): boolean {
  if (key.scopeType === "all") return true;
  if (key.scopeType === "projects") return !!entity.projectId && (key.scopeIds ?? []).includes(entity.projectId);
  if (key.scopeType === "apps") return !!entity.appId && (key.scopeIds ?? []).includes(entity.appId);
  return false;
}
export function entityForApp(ctx: Ctx, appId: string) {
  const a = ctx.db.select().from(t.apps).where(eq(t.apps.id, appId)).get();
  return a ? { projectId: a.projectId, appId: a.id } : {};
}
export function entityForProject(ctx: Ctx, projectId: string) { return { projectId }; }

export function exportJson(ctx: Ctx) {
  return {
    projects: ctx.db.select().from(t.projects).all(),
    apps: ctx.db.select().from(t.apps).all(),
    appVersions: ctx.db.select().from(t.appVersions).all(),
    targets: ctx.db.select().from(t.targets).all(),
    builds: ctx.db.select().from(t.builds).all(),
    tasks: ctx.db.select().from(t.tasks).all(),
    taskApps: ctx.db.select().from(t.taskApps).all(),
    taskTargets: ctx.db.select().from(t.taskTargets).all(),
    testRuns: ctx.db.select().from(t.testRuns).all(),
    results: ctx.db.select().from(t.results).all(),
    comments: ctx.db.select().from(t.comments).all(),
    apiKeys: ctx.db.select().from(t.apiKeys).all().map(({ keyHash: _h, ...rest }) => rest),
  };
}
export function importJson(ctx: Ctx, data: Record<string, unknown[]>) {
  // Re-insert preserving ids, skipping existing. Order matters for FKs:
  // hierarchy → tasks → builds → runs → results → comments.
  // (api_keys are exported without hashes, so they are never re-imported.)
  let imported = 0;
  // Column-agnostic import: only the allowlisted tables/columns below are
  // written, values are bound as parameters, existing ids are skipped.
  const tables: [string, string[]][] = [
    ["projects", ["id", "name", "slug", "description", "color", "icon", "archived", "created_at", "updated_at"]],
    ["apps", ["id", "project_id", "name", "slug", "tech", "repo_url", "color", "archived", "created_at", "updated_at"]],
    ["app_versions", ["id", "app_id", "name", "status", "target_date", "notes", "created_at", "updated_at"]],
    ["targets", ["id", "app_id", "platform", "display_name", "distribution_notes", "archived", "created_at", "updated_at"]],
    ["tasks", ["id", "project_id", "title", "description", "steps", "expected", "tags", "priority", "type", "source", "refs", "archived", "created_at", "updated_at"]],
    ["task_apps", ["task_id", "app_id"]],
    ["task_targets", ["task_id", "target_id"]],
    ["builds", ["id", "target_id", "version", "build_number", "channel", "app_version_id", "notes", "created_by", "created_at"]],
    ["test_runs", ["id", "build_id", "filter_type", "filter_tag", "status", "created_by", "created_at", "completed_at"]],
    ["results", ["id", "run_id", "task_id", "status", "note", "tester", "updated_at", "explicit_todo"]],
    ["comments", ["id", "entity_type", "entity_id", "author", "body", "created_at"]],
  ];
  const camelToSnake = (k: string) => k.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase());
  const errors: string[] = [];
  const skipped: string[] = [];
  for (const [table, cols] of tables) {
    const rows = (data[table] ?? data[table.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())] ?? []) as Record<string, unknown>[];
    for (const r of rows) {
      const vals: unknown[] = []; const useCols: string[] = [];
      for (const col of cols) {
        const key = Object.keys(r).find((k) => camelToSnake(k) === col);
        if (key === undefined) continue;
        let v = r[key];
        // Drizzle exports booleans as true/false; SQLite INTEGER columns
        // (archived) only accept 0/1 — binding a boolean throws.
        if (typeof v === "boolean") v = v ? 1 : 0;
        else if (typeof v === "object" && v !== null) v = JSON.stringify(v);
        useCols.push(col); vals.push(v);
      }
      const rowKey = String(r.id ?? r.task_id ?? "?");
      if (!useCols.includes("id") && table !== "task_apps" && table !== "task_targets") {
        skipped.push(`${table} ${rowKey}: missing id`);
        continue;
      }
      if (!useCols.length) { skipped.push(`${table} ${rowKey}: no recognised columns`); continue; }
      // Existence is checked explicitly: INSERT OR IGNORE silently swallows
      // FK failures too, which misreported e.g. an app with a missing
      // project as "already exists".
      let exists = false;
      if (table === "task_apps" || table === "task_targets") {
        const keyCols = table === "task_apps" ? ["task_id", "app_id"] : ["task_id", "target_id"];
        if (keyCols.every((c) => useCols.includes(c))) {
          const kv = keyCols.map((c) => vals[useCols.indexOf(c)]);
          exists = !!ctx.sqlite.prepare(`SELECT 1 FROM ${table} WHERE ${keyCols.map((c) => `${c}=?`).join(" AND ")}`).get(...kv);
        }
      } else if (useCols.includes("id")) {
        exists = !!ctx.sqlite.prepare(`SELECT 1 FROM ${table} WHERE id=?`).get(vals[useCols.indexOf("id")]);
      }
      if (exists) { skipped.push(`${table} ${rowKey}: already exists`); continue; }
      const placeholders = useCols.map(() => "?").join(",");
      try {
        const info = ctx.sqlite.prepare(`INSERT INTO ${table} (${useCols.join(",")}) VALUES (${placeholders})`).run(...vals);
        imported += info.changes;
        if (info.changes === 0) errors.push(`${table} ${rowKey}: insert reported no change`);
      } catch (e: any) {
        if (/UNIQUE constraint failed/i.test(e?.message ?? "")) skipped.push(`${table} ${rowKey}: duplicate unique value (${e?.message ?? e})`);
        else errors.push(`${table} ${rowKey}: ${e?.message ?? e}`);
      }
    }
  }
  recordActivity(ctx, "project", "import", "import", `${imported} rows, ${errors.length} errors, ${skipped.length} skipped`);
  return { imported, errors, skipped };
}

export function backupToFile(ctx: Ctx, dest: string) {
  // better-sqlite3 backup API: returns promise
  return (ctx.sqlite as unknown as { backup(dest: string): Promise<void> }).backup(dest);
}
export { AppError, resolveApp, resolveProject };
