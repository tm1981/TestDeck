import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";

export const PLATFORMS = ["Android", "iOS", "Windows", "macOS", "Linux", "Web", "Samsung TV", "LG TV", "Android TV", "Other"] as const;
export type Platform = (typeof PLATFORMS)[number];

const id = () => text("id").primaryKey();
const createdAt = () => integer("created_at").notNull().$defaultFn(() => Date.now());
const updatedAt = () => integer("updated_at").notNull().$defaultFn(() => Date.now());

export const projects = sqliteTable("projects", {
  id: id(), name: text("name").notNull(), slug: text("slug").notNull().unique(),
  description: text("description").notNull().default(""), color: text("color").notNull().default("#6366f1"),
  icon: text("icon").notNull().default("📁"), archived: integer("archived", { mode: "boolean" }).notNull().default(false),
  createdAt: createdAt(), updatedAt: updatedAt(),
});

export const apps = sqliteTable("apps", {
  id: id(), projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  name: text("name").notNull(), slug: text("slug").notNull(), tech: text("tech").notNull().default(""),
  repoUrl: text("repo_url").notNull().default(""), color: text("color").notNull().default("#0ea5e9"),
  archived: integer("archived", { mode: "boolean" }).notNull().default(false),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [unique("apps_project_slug").on(t.projectId, t.slug), index("apps_project_idx").on(t.projectId)]);

export const appVersions = sqliteTable("app_versions", {
  id: id(), appId: text("app_id").notNull().references(() => apps.id, { onDelete: "cascade" }),
  name: text("name").notNull(), status: text("status").notNull().default("planned"),
  targetDate: integer("target_date"), notes: text("notes").notNull().default(""),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [unique("app_versions_app_name").on(t.appId, t.name), index("app_versions_app_idx").on(t.appId),
  check("app_versions_status_chk", sql`${t.status} IN ('planned','testing','released')`)]);

export const targets = sqliteTable("targets", {
  id: id(), appId: text("app_id").notNull().references(() => apps.id, { onDelete: "cascade" }),
  platform: text("platform").notNull(), displayName: text("display_name").notNull(),
  distributionNotes: text("distribution_notes").notNull().default(""),
  archived: integer("archived", { mode: "boolean" }).notNull().default(false),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [unique("targets_app_platform").on(t.appId, t.platform), index("targets_app_idx").on(t.appId),
  check("targets_platform_chk", sql`${t.platform} IN ('Android','iOS','Windows','macOS','Linux','Web','Samsung TV','LG TV','Android TV','Other')`)]);

export const builds = sqliteTable("builds", {
  id: id(), targetId: text("target_id").notNull().references(() => targets.id, { onDelete: "cascade" }),
  version: text("version").notNull(), buildNumber: text("build_number").notNull(),
  channel: text("channel").notNull().default("internal"), appVersionId: text("app_version_id").references(() => appVersions.id, { onDelete: "set null" }),
  notes: text("notes").notNull().default(""), createdBy: text("created_by").notNull().default("user"),
  createdAt: createdAt(),
}, (t) => [index("builds_target_idx").on(t.targetId, sql`${t.createdAt} DESC`),
  check("builds_channel_chk", sql`${t.channel} IN ('dev','beta','internal','production')`)]);

export const tasks = sqliteTable("tasks", {
  id: id(), projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  title: text("title").notNull(), description: text("description").notNull().default(""),
  steps: text("steps", { mode: "json" }).$type<string[]>().notNull().default([]),
  expected: text("expected").notNull().default(""), tags: text("tags", { mode: "json" }).$type<string[]>().notNull().default([]),
  priority: text("priority").notNull().default("medium"), type: text("type").notNull().default("manual"),
  source: text("source").notNull().default("user"), refs: text("refs", { mode: "json" }).$type<string[]>().notNull().default([]),
  archived: integer("archived", { mode: "boolean" }).notNull().default(false),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [index("tasks_project_idx").on(t.projectId, sql`${t.archived}`),
  check("tasks_priority_chk", sql`${t.priority} IN ('low','medium','high','critical')`),
  check("tasks_type_chk", sql`${t.type} IN ('manual','regression','smoke','exploratory','ui','performance')`)]);

export const taskApps = sqliteTable("task_apps", {
  taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  appId: text("app_id").notNull().references(() => apps.id, { onDelete: "cascade" }),
}, (t) => [unique("task_apps_pk").on(t.taskId, t.appId), index("task_apps_app_idx").on(t.appId)]);

export const taskTargets = sqliteTable("task_targets", {
  taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  targetId: text("target_id").notNull().references(() => targets.id, { onDelete: "cascade" }),
}, (t) => [unique("task_targets_pk").on(t.taskId, t.targetId), index("task_targets_target_idx").on(t.targetId)]);

export const testRuns = sqliteTable("test_runs", {
  id: id(), buildId: text("build_id").notNull().references(() => builds.id, { onDelete: "cascade" }),
  filterType: text("filter_type").notNull().default("all"), filterTag: text("filter_tag"),
  status: text("status").notNull().default("open"), createdBy: text("created_by").notNull().default("user"),
  createdAt: createdAt(), completedAt: integer("completed_at"),
}, (t) => [index("test_runs_build_idx").on(t.buildId, sql`${t.createdAt} DESC`),
  check("test_runs_status_chk", sql`${t.status} IN ('open','completed')`),
  check("test_runs_filter_chk", sql`${t.filterType} IN ('all','smoke','regression')`)]);

export const results = sqliteTable("results", {
  id: id(), runId: text("run_id").notNull().references(() => testRuns.id, { onDelete: "cascade" }),
  taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("todo"), note: text("note").notNull().default(""),
  tester: text("tester").notNull().default("user"), updatedAt: updatedAt(),
  // Set only when a human/agent deliberately records "todo" via recordResult.
  // Run-seeded placeholders stay false, so the merged-status rule can tell a
  // deliberate reset from an automatic placeholder.
  explicitTodo: integer("explicit_todo", { mode: "boolean" }).notNull().default(false),
}, (t) => [unique("results_run_task").on(t.runId, t.taskId), index("results_task_idx").on(t.taskId),
  check("results_status_chk", sql`${t.status} IN ('todo','in_progress','passed','failed','blocked','skipped')`)]);

/** What a result was before its last status change (see undoResult). Not exported. */
export const resultUndo = sqliteTable("result_undo", {
  resultId: text("result_id").primaryKey().references(() => results.id, { onDelete: "cascade" }),
  status: text("status").notNull(), note: text("note").notNull(), tester: text("tester").notNull(),
  updatedAt: integer("updated_at").notNull(),
  explicitTodo: integer("explicit_todo", { mode: "boolean" }).notNull().default(false),
});

export const comments = sqliteTable("comments", {
  id: id(), entityType: text("entity_type").notNull(), entityId: text("entity_id").notNull(),
  author: text("author").notNull().default("user"), body: text("body").notNull(), createdAt: createdAt(),
}, (t) => [index("comments_entity_idx").on(t.entityType, t.entityId, sql`${t.createdAt}`),
  check("comments_entity_chk", sql`${t.entityType} IN ('task','result','run','build')`)]);

export const activityLog = sqliteTable("activity_log", {
  id: id(), actor: text("actor").notNull(), entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(), action: text("action").notNull(), details: text("details").notNull().default(""),
  createdAt: createdAt(),
}, (t) => [index("activity_entity_idx").on(t.entityType, t.entityId, sql`${t.createdAt} DESC`),
  index("activity_actor_idx").on(t.actor, sql`${t.createdAt} DESC`)]);

export const apiKeys = sqliteTable("api_keys", {
  id: id(), name: text("name").notNull(), keyHash: text("key_hash").notNull().unique(),
  prefix: text("prefix").notNull(), scopeType: text("scope_type").notNull().default("all"),
  scopeIds: text("scope_ids", { mode: "json" }).$type<string[]>().notNull().default([]),
  permission: text("permission").notNull().default("read"), revoked: integer("revoked", { mode: "boolean" }).notNull().default(false),
  lastUsedAt: integer("last_used_at"), createdAt: createdAt(),
}, (t) => [check("api_keys_scope_chk", sql`${t.scopeType} IN ('all','projects','apps')`),
  check("api_keys_perm_chk", sql`${t.permission} IN ('read','write')`)]);

export const adminCredentials = sqliteTable("admin_credentials", {
  id: text("id").primaryKey(), username: text("username").notNull(),
  passwordHash: text("password_hash").notNull(), updatedAt: integer("updated_at").notNull().$defaultFn(() => Date.now()),
});

export const sessions = sqliteTable("sessions", {
  id: id(), tokenHash: text("token_hash").notNull().unique(), username: text("username").notNull(),
  expiresAt: integer("expires_at").notNull(), createdAt: createdAt(),
}, (t) => [index("sessions_token_idx").on(t.tokenHash)]);
