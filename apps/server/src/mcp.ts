import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { eq } from "drizzle-orm";
import { z } from "zod";
import {
  appSummary, bulkCreateTasks, createBuild, createTask, findDuplicate, getRun,
  listTasksFiltered, projectSummary, projectTree, recordResult, startRun,
  type Ctx, updateTask, addComment, getTask, searchTasksFts,
  applicableTasksForTarget, getApp, getTarget,
} from "@testdeck/core";
import * as schema from "@testdeck/core";

const json = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });

type KeyRow = typeof schema.apiKeys.$inferSelect;

/**
 * MCP enforces the same scope/permission rules as REST: read-only keys cannot
 * write, and scoped keys only see/act on their projects or apps. Without this
 * a key minted for one app could create tasks or record results everywhere.
 */
function makeGuard(ctx: Ctx, keyRow?: KeyRow) {
  const deny = (msg: string): never => { throw new Error(msg); };
  const requireWrite = () => { if (keyRow && keyRow.permission !== "write") deny("API key is read-only"); };
  const check = (entity: { projectId?: string; appId?: string }) => {
    if (!keyRow || keyRow.scopeType === "all") return;
    if (keyRow.scopeType === "projects" && entity.projectId && (keyRow.scopeIds ?? []).includes(entity.projectId)) return;
    if (keyRow.scopeType === "apps" && entity.appId && (keyRow.scopeIds ?? []).includes(entity.appId)) return;
    deny("API key is not scoped to this project or app");
  };
  const projectIdOf = (ref: string) => ctx.db.select().from(schema.projects).where(eq(schema.projects.id, ref)).get()
    ?? ctx.db.select().from(schema.projects).where(eq(schema.projects.slug, ref)).get();
  // Project-level gate for apps-scoped keys: the project must contain at
  // least one scoped app. Per-app checks still run where apps are named.
  const checkProject = (ref: string) => {
    if (!keyRow || keyRow.scopeType === "all") return;
    const project = projectIdOf(ref);
    if (!project) deny(`Project '${ref}' not found`);
    const pid = project!.id;
    if (keyRow.scopeType === "projects" && (keyRow.scopeIds ?? []).includes(pid)) return;
    if (keyRow.scopeType === "apps") {
      const hasScopedApp = ctx.db.select().from(schema.apps).where(eq(schema.apps.projectId, pid)).all()
        .some((a) => (keyRow.scopeIds ?? []).includes(a.id));
      if (hasScopedApp) return;
    }
    deny("API key is not scoped to this project or app");
  };
  const appOf = (ref: string, projectRef?: string) => {
    const byId = ctx.db.select().from(schema.apps).where(eq(schema.apps.id, ref)).get();
    if (byId) return byId;
    const bySlug = ctx.db.select().from(schema.apps).where(eq(schema.apps.slug, ref)).all();
    // Slugs repeat across projects ("flutter" in two demo projects):
    // narrow by project when one is given, otherwise only a unique slug resolves.
    if (projectRef) {
      const pid = projectIdOf(projectRef)?.id;
      if (pid) return bySlug.find((a) => a.projectId === pid);
    }
    return bySlug.length === 1 ? bySlug[0] : undefined;
  };
  const entityOfApp = (ref: string, projectRef?: string) => { const a = appOf(ref, projectRef); return a ? { projectId: a.projectId, appId: a.id } : {}; };
  const entityOfTarget = (ref: string) => {
    // Id first; platform only when unique (mirrors core resolveTarget).
    const byId = ctx.db.select().from(schema.targets).where(eq(schema.targets.id, ref)).get();
    if (byId) return entityOfApp(byId.appId);
    const byPlatform = ctx.db.select().from(schema.targets).where(eq(schema.targets.platform, ref)).all();
    return byPlatform.length === 1 ? entityOfApp(byPlatform[0]!.appId) : {};
  };
  const entityOfBuild = (ref: string) => { const b = ctx.db.select().from(schema.builds).where(eq(schema.builds.id, ref)).get(); return b ? entityOfTarget(b.targetId) : {}; };
  const entityOfRun = (ref: string) => { const r = ctx.db.select().from(schema.testRuns).where(eq(schema.testRuns.id, ref)).get(); return r ? entityOfBuild(r.buildId) : {}; };
  const entityOfTask = (ref: string) => {
    const task = ctx.db.select().from(schema.tasks).where(eq(schema.tasks.id, ref)).get();
    if (!task) return {};
    const appIds = ctx.db.select().from(schema.taskApps).where(eq(schema.taskApps.taskId, task.id)).all().map((r) => r.appId);
    // A task spanning several apps is only in scope if every app is.
    if (keyRow?.scopeType === "apps" && (!appIds.length || !appIds.every((id) => (keyRow.scopeIds ?? []).includes(id)))) return {};
    return { projectId: task.projectId, appId: appIds[0] };
  };
  const filterTree = (tree: any[]) => {
    if (!keyRow || keyRow.scopeType === "all") return tree;
    if (keyRow.scopeType === "projects") return tree.filter((p) => (keyRow.scopeIds ?? []).includes(p.id));
    return tree.map((p) => ({ ...p, apps: p.apps.filter((a: any) => (keyRow.scopeIds ?? []).includes(a.id)) })).filter((p) => p.apps.length);
  };
  const filterTasks = (res: any) => {
    if (!keyRow || keyRow.scopeType === "all") return res;
    const items = keyRow.scopeType === "projects"
      ? res.items.filter((t: any) => (keyRow.scopeIds ?? []).includes(t.projectId))
      : res.items.filter((t: any) => (t.appIds ?? []).length > 0 && (t.appIds ?? []).every((id: string) => (keyRow.scopeIds ?? []).includes(id)));
    return { ...res, items };
  };
  return { requireWrite, check, checkProject, projectIdOf, entityOfApp, entityOfTarget, entityOfBuild, entityOfRun, entityOfTask, filterTree, filterTasks, keyRow };
}

/** Default app: single app in project, or single-app-scoped key. */
function defaultApp(ctx: Ctx, project?: string, keyScopeApps?: string[]): string | undefined {
  if (keyScopeApps && keyScopeApps.length === 1) return keyScopeApps[0];
  if (!project) return undefined;
  const tree = projectTree(ctx).find((p) => p.slug === project || p.id === project);
  if (tree && tree.apps.length === 1) return tree.apps[0]!.id;
  return undefined;
}

export function createMcpServer(ctx: Ctx, opts: { keyScopeApps?: string[]; keyRow?: KeyRow } = {}) {
  const g = makeGuard(ctx, opts.keyRow);
  const server = new McpServer({ name: "testdeck", version: "0.1.0" }, { capabilities: { tools: {}, resources: {}, prompts: {} } });

  server.registerTool("list_projects", {
    description: "List all projects with nested apps, targets and each target's latest build + failing count. Start here to discover ids/slugs.",
    inputSchema: {},
  }, async () => json(g.filterTree(projectTree(ctx))));

  server.registerTool("get_summary", {
    description: "Status rollups for a project (all apps) or a single app: latest builds, progress, failing tasks.",
    inputSchema: { project: z.string().optional(), app: z.string().optional() },
  }, async ({ project, app }) => {
    if (app) { g.check(g.entityOfApp(app, project)); return json(appSummary(ctx, app, project)); }
    if (!project) return json({ hint: "Pass project (slug or id) or app. Use list_projects first." });
    g.checkProject(project);
    const summary = projectSummary(ctx, project);
    // Apps-scoped keys see only their apps within the project.
    if (g.keyRow?.scopeType === "apps") {
      const ids = g.keyRow.scopeIds ?? [];
      return json({ ...summary, apps: summary.apps.filter((a: any) => ids.includes(a.id)), recentFailures: [], recentActivity: [] });
    }
    return json(summary);
  });

  server.registerTool("list_tasks", {
    description: "List test tasks, optionally filtered by project, app, target, latest status, tag, or full-text query q. Returns tasks with app/target scope.",
    inputSchema: { project: z.string().optional(), app: z.string().optional(), target: z.string().optional(), status: z.string().optional(), tag: z.string().optional(), q: z.string().optional(), limit: z.number().int().min(1).max(200).default(50) },
  }, async ({ project, app, target, status, tag, q, limit }) => {
    if (project) g.checkProject(project);
    if (app) g.check(g.entityOfApp(app, project));
    if (target) g.check(g.entityOfTarget(target));
    // Scope inside the query, before pagination — filtering the page after
    // the fact returns 0 tasks when another app's newer tasks fill it.
    const scope = g.keyRow?.scopeType === "apps" ? { scopeApps: g.keyRow.scopeIds ?? [] }
      : g.keyRow?.scopeType === "projects" ? { scopeProjects: g.keyRow.scopeIds ?? [] } : {};
    return json(g.filterTasks(listTasksFiltered(ctx, { project, app, target, status, tag, q, limit, ...scope })));
  });

  server.registerTool("find_similar_tasks", {
    description: "MUST be called before creating tasks. Checks open tasks in the project for a very similar title; returns any duplicate (duplicate:true) instead of creating one.",
    inputSchema: { project: z.string(), text: z.string().min(1) },
  }, async ({ project, text }) => {
    const tree = projectTree(ctx).find((p) => p.slug === project || p.id === project);
    if (!tree) return json({ error: "project not found", project });
    g.checkProject(tree.id);
    // Only duplicates fully inside an apps-scoped key's scope are reported.
    const dup = findDuplicate(ctx, tree.id, text, 0.72, g.keyRow?.scopeType === "apps" ? g.keyRow.scopeIds ?? [] : undefined);
    if (!dup) return json({ duplicate: false, similar: [] });
    return json({ duplicate: true, task: dup, suggestShared: dup.appIds.length === 1 });
  });

  server.registerTool("create_test_task", {
    description: "Create one test task. Call find_similar_tasks first. apps: app ids/slugs (one = app-specific, several = shared). targets: optional restriction (omit = all targets of the apps).",
    inputSchema: {
      project: z.string(), apps: z.array(z.string()).min(1), targets: z.array(z.string()).optional(),
      title: z.string().min(1), description: z.string().default(""), steps: z.array(z.string()).default([]),
      expected: z.string().default(""), priority: z.enum(["low", "medium", "high", "critical"]).default("medium"),
      type: z.enum(["manual", "regression", "smoke", "exploratory", "ui", "performance"]).default("manual"),
      tags: z.array(z.string()).default([]), refs: z.array(z.string()).default([]),
    },
  }, async (args) => {
    g.requireWrite();
    const project = g.projectIdOf(args.project);
    if (!project) throw new Error(`Project '${args.project}' not found`);
    g.checkProject(project.id);
    for (const a of args.apps) g.check(g.entityOfApp(a, project.id));
    const app = args.apps[0] ?? defaultApp(ctx, args.project, opts.keyScopeApps);
    return json(createTask(ctx, { ...args, apps: args.apps.length ? args.apps : (app ? [app] : []), source: ctx.actor.name }, { visibleAppIds: g.keyRow?.scopeType === "apps" ? g.keyRow.scopeIds ?? [] : undefined }));
  });

  server.registerTool("create_test_tasks_bulk", {
    description: "Create up to 100 test tasks at once. Duplicates are skipped and returned in `duplicates`. Call find_similar_tasks first for each title when unsure.",
    inputSchema: { project: z.string(), tasks: z.array(z.object({
      apps: z.array(z.string()).min(1), targets: z.array(z.string()).optional(), title: z.string().min(1),
      description: z.string().default(""), steps: z.array(z.string()).default([]), expected: z.string().default(""),
      priority: z.enum(["low", "medium", "high", "critical"]).default("medium"),
      type: z.enum(["manual", "regression", "smoke", "exploratory", "ui", "performance"]).default("manual"),
      tags: z.array(z.string()).default([]), refs: z.array(z.string()).default([]),
    })).min(1).max(100) },
  }, async ({ project, tasks }) => {
    g.requireWrite();
    const proj = g.projectIdOf(project);
    if (!proj) throw new Error(`Project '${project}' not found`);
    g.checkProject(proj.id);
    for (const t of tasks) for (const a of t.apps) g.check(g.entityOfApp(a, proj.id));
    return json(bulkCreateTasks(ctx, project, tasks as unknown as Record<string, unknown>[], { visibleAppIds: g.keyRow?.scopeType === "apps" ? g.keyRow.scopeIds ?? [] : undefined }));
  });

  server.registerTool("update_task", {
    description: "Update a task by id: title, description, steps, expected, tags, priority, type, refs, apps, targets, archived.",
    inputSchema: { id: z.string(), fields: z.record(z.string(), z.unknown()) },
  }, async ({ id, fields }) => {
    g.requireWrite();
    g.check(g.entityOfTask(id));
    // Moving a task into apps/targets outside the key's scope is also denied.
    if (Array.isArray(fields.apps)) for (const a of fields.apps) g.check(g.entityOfApp(String(a)));
    if (Array.isArray(fields.targets)) for (const tg of fields.targets) g.check(g.entityOfTarget(String(tg)));
    return json(updateTask(ctx, id, fields));
  });

  server.registerTool("add_comment", {
    description: "Add a comment to a task (taskId) or other entity.",
    inputSchema: { taskId: z.string(), text: z.string().min(1), entityType: z.enum(["task", "result", "run", "build"]).default("task") },
  }, async ({ taskId, text, entityType }) => {
    g.requireWrite();
    if (entityType === "task") g.check(g.entityOfTask(taskId));
    else if (entityType === "run") g.check(g.entityOfRun(taskId));
    else if (entityType === "build") g.check(g.entityOfBuild(taskId));
    else {
      // result: resolve via its run
      const r = ctx.db.select().from(schema.results).where(eq(schema.results.id, taskId)).get();
      if (!r) throw new Error(`Result '${taskId}' not found`);
      g.check(g.entityOfRun(r.runId));
    }
    return json(addComment(ctx, entityType, taskId, text));
  });

  server.registerTool("register_build", {
    description: "Register a new build for a target (id or platform). Optionally start a test run with filter all|smoke|regression. Use after CI/TestFlight builds.",
    inputSchema: { target: z.string(), version: z.string(), buildNumber: z.string(), channel: z.enum(["dev", "beta", "internal", "production"]).default("internal"), startRun: z.enum(["all", "smoke", "regression"]).optional(), notes: z.string().default("") },
  }, async (args) => { g.requireWrite(); g.check(g.entityOfTarget(args.target)); return json(createBuild(ctx, { ...args })); });

  server.registerTool("start_test_run", {
    description: "Start a test run for a build, snapshotting applicable tasks (filter all|smoke|regression, optionally by tag).",
    inputSchema: { build: z.string(), filter: z.enum(["all", "smoke", "regression"]).default("all"), tag: z.string().optional() },
  }, async ({ build, filter, tag }) => { g.requireWrite(); g.check(g.entityOfBuild(build)); return json(startRun(ctx, build, { filter, tag })); });

  server.registerTool("get_run_status", {
    description: "Get a run with its results, build, and progress counts.",
    inputSchema: { run: z.string() },
  }, async ({ run }) => {
    g.check(g.entityOfRun(run));
    const r = getRun(ctx, run);
    const counts = r.results.reduce<Record<string, number>>((m, x) => { m[x.status] = (m[x.status] ?? 0) + 1; return m; }, {});
    return json({ ...r, counts });
  });

  server.registerTool("record_result", {
    description: "Record a result for a task in a run: status todo|in_progress|passed|failed|blocked|skipped, optional note (required in spirit for failed).",
    inputSchema: { run: z.string(), task: z.string(), status: z.enum(["todo", "in_progress", "passed", "failed", "blocked", "skipped"]), note: z.string().optional() },
  }, async ({ run, task, status, note }) => {
    g.requireWrite();
    g.check(g.entityOfRun(run));
    g.check(g.entityOfTask(task));
    return json(recordResult(ctx, run, { task, status, note }));
  });

  // Resources
  server.registerResource("project-tree", "testdeck://projects", { description: "All projects with apps and targets", mimeType: "application/json" }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(g.filterTree(projectTree(ctx))) }],
  }));
  server.registerResource("open-tasks", new ResourceTemplate("testdeck://apps/{appId}/open-tasks", { list: undefined }), { description: "Open (todo/in-progress) tasks for an app", mimeType: "application/json" }, async (uri, vars) => {
    const appId = String(vars.appId);
    g.check(g.entityOfApp(appId));
    // "todo" without a target = open on any applicable platform. Filtering
    // in the query keeps the 200 cap on open tasks, not on all tasks.
    // Apply the key's scope inside the query, like list_tasks: an apps-scoped
    // key must not see tasks shared with an app outside its scope.
    const scope = g.keyRow?.scopeType === "apps" ? { scopeApps: g.keyRow.scopeIds ?? [] }
      : g.keyRow?.scopeType === "projects" ? { scopeProjects: g.keyRow.scopeIds ?? [] } : {};
    const tasks = listTasksFiltered(ctx, { app: appId, status: "todo", limit: 200, ...scope }).items;
    return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(tasks) }] };
  });
  server.registerResource("latest-run", new ResourceTemplate("testdeck://targets/{targetId}/latest-run", { list: undefined }), { description: "Latest test run for a target", mimeType: "application/json" }, async (uri, vars) => {
    const tg = getTarget(ctx, String(vars.targetId));
    g.check(g.entityOfTarget(tg.id));
    const builds = ctx.sqlite.prepare("SELECT id FROM builds WHERE target_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1").all(tg.id) as { id: string }[];
    const run = builds[0] ? ctx.sqlite.prepare("SELECT * FROM test_runs WHERE build_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(builds[0].id) : null;
    return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(run ? getRun(ctx, (run as { id: string }).id) : null) }] };
  });

  server.registerPrompt("generate_test_tasks", {
    description: "Given a code change, produce good manual test tasks for TestDeck (call find_similar_tasks first, then create_test_tasks_bulk).",
    argsSchema: { change: z.string(), files: z.string().optional(), project: z.string().optional() },
  }, async ({ change, files, project }) => ({
    messages: [{ role: "user" as const, content: { type: "text" as const, text:
      `Generate TestDeck test tasks for this code change.\nProject: ${project ?? "(detect via list_projects)"}\nChanged files: ${files ?? "(not provided)"}\n\nChange:\n${change}\n\nRules: 1) Call list_projects, then find_similar_tasks(project, title) for each candidate title. 2) Write concrete, independently runnable tasks: steps (ordered, numbered actions), expected result, which apps/targets are affected (restrict targets e.g. PiP only Android+iOS, D-pad only TV), edge cases and regression risks. 3) Tag with the feature area and add changed files as refs. 4) Use priority/type sensibly (smoke for critical paths, regression for risky areas). 5) Create with create_test_tasks_bulk. Do not create duplicates.` } }],
  }));

  return server;
}
