import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { serveStatic } from "@hono/node-server/serve-static";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  addComment, appSummary, appVersionMatrix, backupToFile, bulkCreateTasks, completeRun, createApp,
  createBuild, createProject, createTarget, createTask, createVersion, deleteApp,
  deleteProject, deleteTarget, deleteTask, exportJson, getApp, getProject, getRun, getTarget,
  getTask, importJson, listActivity, listApiKeys, listApps, listBuilds, listComments,
  listProjects, listTasksFiltered, listTargets, listVersions, openDb, projectSummary, recordTargetResult, targetChecklist,
  projectTree, pullNewTasks, recordResult, resolveProject, resolveTargetByPath, revokeApiKey, startRun, updateApp,
  updateProject, updateTarget, updateTask, updateVersion, createApiKey, agentInbox, undoResult,
  type Ctx,
} from "@testdeck/core";
import {
  BulkTaskSchema, ChangePasswordSchema, CommentSchema, CreateAppSchema, CreateApiKeySchema, CreateBuildSchema,
  CreateProjectSchema, CreateRunSchema, CreateTargetSchema, CreateTaskSchema, CreateVersionSchema,
  LoginSchema, RecordResultSchema, TaskFiltersSchema, UpdateAppSchema,
  UpdateProjectSchema, UpdateTargetSchema, UpdateVersionSchema, UndoResultSchema,
} from "@testdeck/core";
import { AppError } from "@testdeck/core";
import * as schema from "@testdeck/core";
import { createAuthState, principalFromCookie, principalFromKey, checkRateLimit, assertKeyAccess, keyIsScoped, tokenBucketKey, login, logout, sessionCookie, clearCookie, type AuthState, type Principal } from "./auth.js";
import { createMcpServer } from "./mcp.js";

const Json: z.ZodTypeAny = z.any();
type Vars = { principal: Principal; ctx: Ctx; auth: AuthState };

export function createTestDeckApp() {
  const dbPath = process.env.DATABASE_PATH ?? ".data/testdeck.db";
  const { sqlite, db } = openDb(dbPath);
  let authPromise: Promise<AuthState> | null = null;
  const getAuth = () => (authPromise ??= createAuthState(db, sqlite));

  const app = new OpenAPIHono<{ Variables: Vars }>({
    // Invalid input uses the same { error: { code, message } } shape as every other error.
    defaultHook: (result, c) => {
      if (result.success) return;
      const message = result.error.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message)).join("; ");
      return c.json({ error: { code: "VALIDATION", message, details: result.error.issues } }, 400);
    },
  });

  // Security headers (no CSP on /docs: it loads Scalar from a CDN by design).
  app.use("*", async (c, next) => {
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("X-Frame-Options", "DENY");
    c.header("Referrer-Policy", "strict-origin-when-cross-origin");
    c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (!c.req.path.startsWith("/docs")) {
      c.header("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self' data:");
    }
  });
  const limitBody = bodyLimit({
    maxSize: 5 * 1024 * 1024,
    onError: (c) => c.json({ error: { code: "PAYLOAD_TOO_LARGE", message: "Request body exceeds 5 MB" } }, 413),
  });
  app.use("/api/*", limitBody);
  app.use("/mcp", limitBody);

  app.onError((err, c) => {
    if (err instanceof AppError) return c.json({ error: { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) } }, err.status as 400);
    const status = (err as { status?: number }).status ?? 500;
    console.error(err);
    return c.json({ error: { code: status === 403 ? "FORBIDDEN" : status === 401 ? "UNAUTHORIZED" : "INTERNAL", message: err.message } }, status as 400);
  });

  const needAuth = async (c: { req: { header: (n: string) => string | undefined }; set: (k: string, v: unknown) => void }, next: () => Promise<void>) => {
    const auth = await getAuth();
    const authz = c.req.header("authorization");
    let principal: Principal | null = null;
    if (authz?.startsWith("Bearer ")) {
      if (!checkRateLimit(auth, tokenBucketKey(authz.slice(7)))) { const e = new Error("Rate limit exceeded"); (e as { status?: number }).status = 429; throw e; }
      principal = principalFromKey(auth, authz.slice(7));
    } else principal = principalFromCookie(auth, c.req.header("cookie"));
    if (!principal) { const e = new Error("Authentication required"); (e as { status?: number }).status = 401; throw e; }
    c.set("principal", principal); c.set("auth", auth);
    c.set("ctx", { db, sqlite, actor: principal.actor } as Ctx);
    await next();
  };
  app.use("/api/v1/*", async (c, next) => {
    if (c.req.path === "/api/v1/auth/login" || c.req.path === "/api/v1/openapi.json") return next();
    return needAuth(c as never, next);
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ok = (c: any, data: unknown, status = 200) => c.json(data, status);

  // Scoped API keys see only their projects/apps in list endpoints.
  type CtxLike = { get: (k: string) => Principal };
  const myScopeIds = (c: CtxLike) => c.get("principal").keyRow?.scopeIds ?? [];
  const scopedProjects = (c: CtxLike, all: any[]) => {
    if (!keyIsScoped(c.get("principal"))) return all;
    const key = c.get("principal").keyRow!;
    if (key.scopeType === "projects") return all.filter((p) => myScopeIds(c).includes(p.id));
    const allowed = new Set(db.select().from(schema.apps).all().filter((a) => myScopeIds(c).includes(a.id)).map((a) => a.projectId));
    return all.filter((p) => allowed.has(p.id));
  };
  const scopedTree = (c: CtxLike, tree: any[]) => {
    if (!keyIsScoped(c.get("principal"))) return tree;
    const key = c.get("principal").keyRow!;
    if (key.scopeType === "projects") return tree.filter((p) => myScopeIds(c).includes(p.id));
    return tree.filter((p) => p.apps.length).map((p) => ({ ...p, apps: p.apps.filter((a: any) => myScopeIds(c).includes(a.id)) })).filter((p) => p.apps.length);
  };
  const scopedTasks = (c: CtxLike, res: any) => {
    if (!keyIsScoped(c.get("principal"))) return res;
    const key = c.get("principal").keyRow!;
    // A multi-app task is in scope only if every app is (matches assertKeyAccess).
    const items = key.scopeType === "projects"
      ? res.items.filter((t: any) => myScopeIds(c).includes(t.projectId))
      : res.items.filter((t: any) => (t.appIds ?? []).length > 0 && (t.appIds ?? []).every((id: string) => myScopeIds(c).includes(id)));
    return { ...res, items };
  };

  // ---- Auth ----
  app.openapi(createRoute({ method: "post", path: "/api/v1/auth/login", request: { body: { required: true, content: { "application/json": { schema: LoginSchema } } } }, responses: { 200: { description: "ok", content: { "application/json": { schema: Json } } } } }), async (c) => {
    const auth = await getAuth(); const { username, password } = c.req.valid("json");
    const token = await login(auth, username, password);
    if (!token) return c.json({ error: { code: "INVALID_CREDENTIALS", message: "Invalid username or password" } }, 401);
    c.header("set-cookie", sessionCookie(auth, token));
    return ok(c, { username, ok: true });
  });
  app.openapi(createRoute({ method: "post", path: "/api/v1/auth/logout", responses: { 200: { description: "ok", content: { "application/json": { schema: Json } } } } }), async (c) => {
    const auth = c.get("auth"); logout(auth, c.get("principal")?.sessionToken); c.header("set-cookie", clearCookie(auth)); return ok(c, { ok: true });
  });
  app.openapi(createRoute({ method: "get", path: "/api/v1/auth/me", responses: { 200: { description: "me", content: { "application/json": { schema: Json } } } } }), (c) => {
    // Never echo the raw session token or the key's hash.
    const { sessionToken: _token, keyRow, ...principal } = c.get("principal");
    if (!keyRow) return ok(c, { principal });
    const { keyHash: _hash, ...safeKey } = keyRow;
    return ok(c, { principal: { ...principal, keyRow: safeKey } });
  });
  app.openapi(createRoute({ method: "post", path: "/api/v1/auth/change-password", request: { body: { required: true, content: { "application/json": { schema: ChangePasswordSchema } } } }, responses: { 200: { description: "changed", content: { "application/json": { schema: Json } } } } }), async (c) => {
    if (c.get("principal").kind !== "user") return c.json({ error: { code: "FORBIDDEN", message: "Password change requires admin login" } }, 403);
    const { changePassword } = await import("./auth.js");
    const { currentPassword, newPassword } = c.req.valid("json");
    const result = await changePassword(c.get("auth"), currentPassword, newPassword, c.get("principal")?.sessionToken);
    if (!result.ok) return c.json({ error: { code: "INVALID_CURRENT_PASSWORD", message: result.reason } }, 401);
    return ok(c, { ok: true });
  });

  // ---- Projects / Apps / Versions / Targets ----
  app.openapi(createRoute({ method: "get", path: "/api/v1/projects", responses: { 200: { description: "list", content: { "application/json": { schema: Json } } } } }), (c) => ok(c, scopedProjects(c, listProjects(c.get("ctx")))));
  app.openapi(createRoute({ method: "post", path: "/api/v1/projects", request: { body: { required: true, content: { "application/json": { schema: CreateProjectSchema } } } }, responses: { 201: { description: "created", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { write: true, db, sqlite }); return ok(c, createProject(c.get("ctx"), c.req.valid("json")), 201); });
  app.openapi(createRoute({ method: "get", path: "/api/v1/projects/{projectId}", request: { params: z.object({ projectId: z.string() }) }, responses: { 200: { description: "get", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { projectId: c.req.valid("param").projectId, db, sqlite }); return ok(c, getProject(c.get("ctx"), c.req.valid("param").projectId)); });
  app.openapi(createRoute({ method: "patch", path: "/api/v1/projects/{projectId}", request: { params: z.object({ projectId: z.string() }), body: { required: true, content: { "application/json": { schema: UpdateProjectSchema } } } }, responses: { 200: { description: "updated", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { write: true, projectId: c.req.valid("param").projectId, db, sqlite }); return ok(c, updateProject(c.get("ctx"), c.req.valid("param").projectId, c.req.valid("json") as Record<string, unknown>)); });
  app.openapi(createRoute({ method: "delete", path: "/api/v1/projects/{projectId}", request: { params: z.object({ projectId: z.string() }) }, responses: { 200: { description: "deleted", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { write: true, projectId: c.req.valid("param").projectId, db, sqlite }); return ok(c, deleteProject(c.get("ctx"), c.req.valid("param").projectId)); });

  app.openapi(createRoute({ method: "get", path: "/api/v1/projects/{projectId}/apps", request: { params: z.object({ projectId: z.string() }) }, responses: { 200: { description: "list", content: { "application/json": { schema: Json } } } } }), (c) => {
    const principal = c.get("principal");
    if (keyIsScoped(principal) && principal.keyRow!.scopeType === "apps") {
      // Apps-scoped keys may list a project only if they have an app in it,
      // and then see only their own apps.
      const apps = listApps(c.get("ctx"), c.req.valid("param").projectId);
      const mine = apps.filter((a) => (principal.keyRow!.scopeIds ?? []).includes(a.id));
      if (!mine.length) return c.json({ error: { code: "FORBIDDEN", message: "API key is not scoped to this project" } }, 403);
      return ok(c, mine);
    }
    assertKeyAccess(principal, { projectId: c.req.valid("param").projectId, db, sqlite });
    return ok(c, listApps(c.get("ctx"), c.req.valid("param").projectId));
  });
  app.openapi(createRoute({ method: "post", path: "/api/v1/projects/{projectId}/apps", request: { params: z.object({ projectId: z.string() }), body: { required: true, content: { "application/json": { schema: CreateAppSchema } } } }, responses: { 201: { description: "created", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { write: true, projectId: c.req.valid("param").projectId, db, sqlite }); return ok(c, createApp(c.get("ctx"), c.req.valid("param").projectId, c.req.valid("json")), 201); });
  app.openapi(createRoute({ method: "get", path: "/api/v1/apps/{appId}", request: { params: z.object({ appId: z.string() }) }, responses: { 200: { description: "get", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { appId: c.req.valid("param").appId, db, sqlite }); return ok(c, getApp(c.get("ctx"), c.req.valid("param").appId)); });
  // Slugs are unique only within a project (two projects can both have a "flutter" app),
  // so app pages must resolve by project + slug, not slug alone.
  app.openapi(createRoute({ method: "get", path: "/api/v1/projects/{projectSlug}/apps/{appSlug}", request: { params: z.object({ projectSlug: z.string(), appSlug: z.string() }) }, responses: { 200: { description: "get app by project+slug", content: { "application/json": { schema: Json } } } } }), (c) => {
    const { projectSlug, appSlug } = c.req.valid("param");
    const project = resolveProject(c.get("ctx"), projectSlug);
    const app = project ? listApps(c.get("ctx"), project.id).find((a) => a.slug === appSlug) : undefined;
    if (!app) return c.json({ error: { code: "NOT_FOUND", message: `App '${appSlug}' not found in project '${projectSlug}'` } }, 404);
    // Check the resolved app (apps-scoped keys may not pass a project check).
    assertKeyAccess(c.get("principal"), { appId: app.id, db, sqlite });
    return ok(c, app);
  });
  app.openapi(createRoute({ method: "patch", path: "/api/v1/apps/{appId}", request: { params: z.object({ appId: z.string() }), body: { required: true, content: { "application/json": { schema: UpdateAppSchema } } } }, responses: { 200: { description: "updated", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { write: true, appId: c.req.valid("param").appId, db, sqlite }); return ok(c, updateApp(c.get("ctx"), c.req.valid("param").appId, c.req.valid("json") as Record<string, unknown>)); });
  app.openapi(createRoute({ method: "delete", path: "/api/v1/apps/{appId}", request: { params: z.object({ appId: z.string() }) }, responses: { 200: { description: "deleted", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { write: true, appId: c.req.valid("param").appId, db, sqlite }); return ok(c, deleteApp(c.get("ctx"), c.req.valid("param").appId)); });

  app.openapi(createRoute({ method: "get", path: "/api/v1/apps/{appId}/versions", request: { params: z.object({ appId: z.string() }) }, responses: { 200: { description: "list", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { appId: c.req.valid("param").appId, db, sqlite }); return ok(c, listVersions(c.get("ctx"), c.req.valid("param").appId)); });
  app.openapi(createRoute({ method: "post", path: "/api/v1/apps/{appId}/versions", request: { params: z.object({ appId: z.string() }), body: { required: true, content: { "application/json": { schema: CreateVersionSchema } } } }, responses: { 201: { description: "created", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { write: true, appId: c.req.valid("param").appId, db, sqlite }); return ok(c, createVersion(c.get("ctx"), c.req.valid("param").appId, c.req.valid("json")), 201); });
  app.openapi(createRoute({ method: "patch", path: "/api/v1/versions/{id}", request: { params: z.object({ id: z.string() }), body: { required: true, content: { "application/json": { schema: UpdateVersionSchema } } } }, responses: { 200: { description: "updated", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { write: true, versionId: c.req.valid("param").id, db, sqlite }); return ok(c, updateVersion(c.get("ctx"), c.req.valid("param").id, c.req.valid("json") as Record<string, unknown>)); });
  app.openapi(createRoute({ method: "get", path: "/api/v1/versions/{id}/matrix", request: { params: z.object({ id: z.string() }) }, responses: { 200: { description: "matrix", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { versionId: c.req.valid("param").id, db, sqlite }); return ok(c, appVersionMatrix(c.get("ctx"), c.req.valid("param").id)); });

  app.openapi(createRoute({ method: "get", path: "/api/v1/apps/{appId}/targets", request: { params: z.object({ appId: z.string() }) }, responses: { 200: { description: "list", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { appId: c.req.valid("param").appId, db, sqlite }); return ok(c, listTargets(c.get("ctx"), c.req.valid("param").appId)); });
  app.openapi(createRoute({ method: "post", path: "/api/v1/apps/{appId}/targets", request: { params: z.object({ appId: z.string() }), body: { required: true, content: { "application/json": { schema: CreateTargetSchema } } } }, responses: { 201: { description: "created", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { write: true, appId: c.req.valid("param").appId, db, sqlite }); return ok(c, createTarget(c.get("ctx"), c.req.valid("param").appId, c.req.valid("json")), 201); });
  app.openapi(createRoute({ method: "get", path: "/api/v1/targets/{targetId}", request: { params: z.object({ targetId: z.string() }) }, responses: { 200: { description: "get", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { targetId: c.req.valid("param").targetId, db, sqlite }); return ok(c, getTarget(c.get("ctx"), c.req.valid("param").targetId)); });
  app.openapi(createRoute({ method: "patch", path: "/api/v1/targets/{targetId}", request: { params: z.object({ targetId: z.string() }), body: { required: true, content: { "application/json": { schema: UpdateTargetSchema } } } }, responses: { 200: { description: "updated", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { write: true, targetId: c.req.valid("param").targetId, db, sqlite }); return ok(c, updateTarget(c.get("ctx"), c.req.valid("param").targetId, c.req.valid("json") as Record<string, unknown>)); });
  app.openapi(createRoute({ method: "delete", path: "/api/v1/targets/{targetId}", request: { params: z.object({ targetId: z.string() }) }, responses: { 200: { description: "deleted", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { write: true, targetId: c.req.valid("param").targetId, db, sqlite }); return ok(c, deleteTarget(c.get("ctx"), c.req.valid("param").targetId)); });

  // ---- Builds ----
  app.openapi(createRoute({ method: "get", path: "/api/v1/targets/{targetId}/builds", request: { params: z.object({ targetId: z.string() }) }, responses: { 200: { description: "list", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { targetId: c.req.valid("param").targetId, db, sqlite }); return ok(c, listBuilds(c.get("ctx"), c.req.valid("param").targetId)); });
  app.openapi(createRoute({ method: "post", path: "/api/v1/builds", request: { body: { required: true, content: { "application/json": { schema: CreateBuildSchema } } } }, responses: { 201: { description: "created", content: { "application/json": { schema: Json } } } } }), (c) => {
    const input = c.req.valid("json"); assertKeyAccess(c.get("principal"), { write: true, targetId: input.target, db, sqlite });
    return ok(c, createBuild(c.get("ctx"), input), 201);
  });
  app.openapi(createRoute({ method: "post", path: "/api/v1/projects/{projectSlug}/apps/{appSlug}/targets/{platform}/builds", request: { params: z.object({ projectSlug: z.string(), appSlug: z.string(), platform: z.string() }), body: { required: true, content: { "application/json": { schema: CreateBuildSchema.omit({ target: true }) } } } }, responses: { 201: { description: "created", content: { "application/json": { schema: Json } } } } }), (c) => {
    const p = c.req.valid("param"); const input = c.req.valid("json");
    const target = resolveTargetByPath(c.get("ctx"), p.projectSlug, p.appSlug, p.platform);
    assertKeyAccess(c.get("principal"), { write: true, targetId: target.id, db, sqlite });
    return ok(c, createBuild(c.get("ctx"), { ...input, target: p.platform }, { project: p.projectSlug, app: p.appSlug, platform: p.platform }), 201);
  });

  // ---- Platform checklist (the simple, primary flow) ----
  app.openapi(createRoute({ method: "get", path: "/api/v1/targets/{targetId}/checklist", request: { params: z.object({ targetId: z.string() }) }, responses: { 200: { description: "checklist", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { targetId: c.req.valid("param").targetId, db, sqlite }); return ok(c, targetChecklist(c.get("ctx"), c.req.valid("param").targetId)); });
  app.openapi(createRoute({ method: "post", path: "/api/v1/targets/{targetId}/results", request: { params: z.object({ targetId: z.string() }), body: { required: true, content: { "application/json": { schema: RecordResultSchema } } } }, responses: { 200: { description: "marked", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { write: true, targetId: c.req.valid("param").targetId, db, sqlite }); return ok(c, recordTargetResult(c.get("ctx"), c.req.valid("param").targetId, c.req.valid("json"))); });

  // ---- Runs / Results ----
  app.openapi(createRoute({ method: "post", path: "/api/v1/builds/{buildId}/runs", request: { params: z.object({ buildId: z.string() }), body: { content: { "application/json": { schema: CreateRunSchema } } } }, responses: { 201: { description: "created", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { write: true, buildId: c.req.valid("param").buildId, db, sqlite }); return ok(c, startRun(c.get("ctx"), c.req.valid("param").buildId, c.req.valid("json")), 201); });
  app.openapi(createRoute({ method: "get", path: "/api/v1/runs/{runId}", request: { params: z.object({ runId: z.string() }) }, responses: { 200: { description: "get", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { runId: c.req.valid("param").runId, db, sqlite }); return ok(c, getRun(c.get("ctx"), c.req.valid("param").runId)); });
  app.openapi(createRoute({ method: "patch", path: "/api/v1/runs/{runId}", request: { params: z.object({ runId: z.string() }) }, responses: { 200: { description: "completed", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { write: true, runId: c.req.valid("param").runId, db, sqlite }); return ok(c, completeRun(c.get("ctx"), c.req.valid("param").runId)); });
  app.openapi(createRoute({ method: "post", path: "/api/v1/runs/{runId}/pull-new-tasks", request: { params: z.object({ runId: z.string() }), body: { content: { "application/json": { schema: z.object({ filter: z.enum(["all", "smoke", "regression"]).optional(), tag: z.string().optional() }) } } } }, responses: { 200: { description: "pulled", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { write: true, runId: c.req.valid("param").runId, db, sqlite }); return ok(c, pullNewTasks(c.get("ctx"), c.req.valid("param").runId, c.req.valid("json") ?? {})); });
  app.openapi(createRoute({ method: "post", path: "/api/v1/runs/{runId}/results", request: { params: z.object({ runId: z.string() }), body: { required: true, content: { "application/json": { schema: RecordResultSchema } } } }, responses: { 200: { description: "recorded", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { write: true, runId: c.req.valid("param").runId, db, sqlite }); return ok(c, recordResult(c.get("ctx"), c.req.valid("param").runId, c.req.valid("json"))); });
  app.openapi(createRoute({ method: "post", path: "/api/v1/runs/{runId}/results/{taskId}/undo", request: { params: z.object({ runId: z.string(), taskId: z.string() }), body: { required: true, content: { "application/json": { schema: UndoResultSchema } } } }, responses: { 200: { description: "restored", content: { "application/json": { schema: Json } } } } }), (c) => { const p = c.req.valid("param"); assertKeyAccess(c.get("principal"), { write: true, runId: p.runId, db, sqlite }); return ok(c, undoResult(c.get("ctx"), p.runId, p.taskId, c.req.valid("json"))); });

  // ---- Tasks ----
  // Scope from the caller's key: passed into listTasksFiltered so it runs
  // before pagination, and into duplicate checks so another app's task is
  // never returned to an apps-scoped key.
  const taskScopeFor = (c: CtxLike) => {
    if (!keyIsScoped(c.get("principal"))) return {};
    const k = c.get("principal").keyRow!;
    return k.scopeType === "apps" ? { scopeApps: k.scopeIds ?? [] } : { scopeProjects: k.scopeIds ?? [] };
  };
  const visibleAppIdsFor = (c: CtxLike) => {
    const p = c.get("principal");
    return p.kind === "key" && p.keyRow?.scopeType === "apps" ? p.keyRow.scopeIds ?? [] : undefined;
  };
  app.openapi(createRoute({ method: "get", path: "/api/v1/tasks", request: { query: TaskFiltersSchema }, responses: { 200: { description: "list", content: { "application/json": { schema: Json } } } } }), (c) => ok(c, scopedTasks(c, listTasksFiltered(c.get("ctx"), { ...(c.req.valid("query") as Record<string, unknown>), ...taskScopeFor(c) } as never))));
  app.openapi(createRoute({ method: "post", path: "/api/v1/tasks/bulk", request: { body: { required: true, content: { "application/json": { schema: BulkTaskSchema } } } }, responses: { 201: { description: "created", content: { "application/json": { schema: Json } } } } }), (c) => {
    const input = c.req.valid("json");
    // Every named app must be in scope, not just the project (apps-scoped keys).
    for (const t of input.tasks) assertKeyAccess(c.get("principal"), { write: true, projectId: input.project, appIds: (t as any).apps, db, sqlite });
    return ok(c, bulkCreateTasks(c.get("ctx"), input.project, input.tasks as unknown as Record<string, unknown>[], { visibleAppIds: visibleAppIdsFor(c) }), 201);
  });
  app.openapi(createRoute({ method: "post", path: "/api/v1/tasks", request: { body: { required: true, content: { "application/json": { schema: CreateTaskSchema } } } }, responses: { 201: { description: "created", content: { "application/json": { schema: Json } } } } }), (c) => {
    const input = c.req.valid("json"); assertKeyAccess(c.get("principal"), { write: true, projectId: input.project, appIds: input.apps, db, sqlite });
    const res = createTask(c.get("ctx"), input, { allowDuplicate: false, visibleAppIds: visibleAppIdsFor(c) });
    return ok(c, res, res.duplicate ? 200 : 201);
  });
  app.openapi(createRoute({ method: "get", path: "/api/v1/tasks/{id}", request: { params: z.object({ id: z.string() }) }, responses: { 200: { description: "get", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { taskId: c.req.valid("param").id, db, sqlite }); return ok(c, getTask(c.get("ctx"), c.req.valid("param").id)); });
  app.openapi(createRoute({ method: "patch", path: "/api/v1/tasks/{id}", request: { params: z.object({ id: z.string() }), body: { required: true, content: { "application/json": { schema: z.object({}).passthrough() } } } }, responses: { 200: { description: "updated", content: { "application/json": { schema: Json } } } } }), (c) => {
    const patch = c.req.valid("json") as Record<string, unknown>;
    assertKeyAccess(c.get("principal"), { write: true, taskId: c.req.valid("param").id, db, sqlite });
    // Moving a task into apps/targets outside the key's scope is also denied.
    if (Array.isArray(patch.apps)) assertKeyAccess(c.get("principal"), { write: true, appIds: patch.apps as string[], db, sqlite });
    if (Array.isArray(patch.targets)) { for (const tid of patch.targets as string[]) assertKeyAccess(c.get("principal"), { write: true, targetId: tid, db, sqlite }); }
    return ok(c, updateTask(c.get("ctx"), c.req.valid("param").id, patch));
  });
  app.openapi(createRoute({ method: "delete", path: "/api/v1/tasks/{id}", request: { params: z.object({ id: z.string() }) }, responses: { 200: { description: "deleted", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { write: true, taskId: c.req.valid("param").id, db, sqlite }); return ok(c, deleteTask(c.get("ctx"), c.req.valid("param").id)); });
  app.openapi(createRoute({ method: "post", path: "/api/v1/tasks/{id}/comments", request: { params: z.object({ id: z.string() }), body: { required: true, content: { "application/json": { schema: CommentSchema } } } }, responses: { 201: { description: "created", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { write: true, taskId: c.req.valid("param").id, db, sqlite }); return ok(c, addComment(c.get("ctx"), "task", c.req.valid("param").id, c.req.valid("json").text), 201); });
  app.openapi(createRoute({ method: "get", path: "/api/v1/tasks/{id}/comments", request: { params: z.object({ id: z.string() }) }, responses: { 200: { description: "list", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { taskId: c.req.valid("param").id, db, sqlite }); return ok(c, listComments(c.get("ctx"), "task", c.req.valid("param").id)); });
  app.openapi(createRoute({ method: "get", path: "/api/v1/tasks/{id}/activity", request: { params: z.object({ id: z.string() }) }, responses: { 200: { description: "activity", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { taskId: c.req.valid("param").id, db, sqlite }); return ok(c, listActivity(c.get("ctx"), "task", c.req.valid("param").id)); });

  // ---- Summaries / tree / inbox / export ----
  app.openapi(createRoute({ method: "get", path: "/api/v1/projects/{id}/summary", request: { params: z.object({ id: z.string() }) }, responses: { 200: { description: "summary", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { projectId: c.req.valid("param").id, db, sqlite }); return ok(c, projectSummary(c.get("ctx"), c.req.valid("param").id)); });
  app.openapi(createRoute({ method: "get", path: "/api/v1/apps/{id}/summary", request: { params: z.object({ id: z.string() }) }, responses: { 200: { description: "summary", content: { "application/json": { schema: Json } } } } }), (c) => { assertKeyAccess(c.get("principal"), { appId: c.req.valid("param").id, db, sqlite }); return ok(c, appSummary(c.get("ctx"), c.req.valid("param").id)); });
  app.openapi(createRoute({ method: "get", path: "/api/v1/builds/compare", request: { query: z.object({ a: z.string(), b: z.string() }) }, responses: { 200: { description: "compare", content: { "application/json": { schema: Json } } } } }), async (c) => {
    const q = c.req.valid("query");
    assertKeyAccess(c.get("principal"), { buildId: q.a, db, sqlite });
    assertKeyAccess(c.get("principal"), { buildId: q.b, db, sqlite });
    const { compareBuilds } = await import("@testdeck/core");
    try { return ok(c, compareBuilds(c.get("ctx"), q.a, q.b)); }
    catch (e) { if (e instanceof AppError) return c.json({ error: { code: e.code, message: e.message } }, e.status as 400); return c.json({ error: { code: "BAD_COMPARE", message: (e as Error).message } }, 400); }
  });
  app.openapi(createRoute({ method: "get", path: "/api/v1/tree", responses: { 200: { description: "tree", content: { "application/json": { schema: Json } } } } }), (c) => ok(c, scopedTree(c, projectTree(c.get("ctx")))));
  app.openapi(createRoute({ method: "get", path: "/api/v1/inbox", request: { query: z.object({ since: z.coerce.number().optional() }) }, responses: { 200: { description: "inbox", content: { "application/json": { schema: Json } } } } }), (c) => { if (keyIsScoped(c.get("principal"))) return c.json({ error: { code: "FORBIDDEN", message: "Scoped API keys cannot read the inbox" } }, 403); return ok(c, agentInbox(c.get("ctx"), c.req.valid("query").since)); });
  // Full-database export: unscoped keys and admin sessions only.
  app.openapi(createRoute({ method: "get", path: "/api/v1/export", responses: { 200: { description: "export", content: { "application/json": { schema: Json } } } } }), (c) => { if (keyIsScoped(c.get("principal"))) return c.json({ error: { code: "FORBIDDEN", message: "Scoped API keys cannot export the whole database" } }, 403); return ok(c, exportJson(c.get("ctx"))); });
  // Import can overwrite hierarchy with caller-supplied ids: admin session only.
  app.openapi(createRoute({ method: "post", path: "/api/v1/import", request: { body: { required: true, content: { "application/json": { schema: Json } } } }, responses: { 200: { description: "imported", content: { "application/json": { schema: Json } } } } }), (c) => { if (c.get("principal").kind !== "user") return c.json({ error: { code: "FORBIDDEN", message: "Import requires admin login" } }, 403); return ok(c, importJson(c.get("ctx"), c.req.valid("json") as Record<string, unknown[]>)); });

  // ---- API keys (admin session only) ----
  const adminOnly = (c: { get: (k: string) => Principal }) => { if (c.get("principal").kind !== "user") { const e = new Error("API key management requires admin login"); (e as { status?: number }).status = 403; throw e; } };
  app.openapi(createRoute({ method: "get", path: "/api/v1/api-keys", responses: { 200: { description: "list", content: { "application/json": { schema: Json } } } } }), (c) => { adminOnly(c); return ok(c, listApiKeys(c.get("ctx"))); });
  app.openapi(createRoute({ method: "post", path: "/api/v1/api-keys", request: { body: { required: true, content: { "application/json": { schema: CreateApiKeySchema } } } }, responses: { 201: { description: "created (key shown once)", content: { "application/json": { schema: Json } } } } }), (c) => { adminOnly(c); return ok(c, createApiKey(c.get("ctx"), c.req.valid("json")), 201); });
  app.openapi(createRoute({ method: "delete", path: "/api/v1/api-keys/{id}", request: { params: z.object({ id: z.string() }) }, responses: { 200: { description: "revoked", content: { "application/json": { schema: Json } } } } }), (c) => { adminOnly(c); return ok(c, revokeApiKey(c.get("ctx"), c.req.valid("param").id)); });

  // ---- Admin backup (binary body, plain route) ----
  app.get("/api/v1/admin/backup", async (c) => {
    adminOnly(c as never);
    // Next to the live database, whatever folder the server was started from.
    const dest = join(dbPath === ":memory:" ? tmpdir() : dirname(dbPath), `testdeck-backup-${Date.now()}.db`);
    await backupToFile(c.get("ctx"), dest);
    c.header("content-type", "application/octet-stream"); c.header("content-disposition", `attachment; filename="testdeck-backup.db"`);
    // Always delete the copy: the download is the backup. Keeping files let any
    // page that triggers this GET (SameSite=Lax cookies) fill the disk.
    let file: Uint8Array<ArrayBuffer>;
    try { file = new Uint8Array(readFileSync(dest)); } finally { rmSync(dest, { force: true }); }
    return c.body(file);
  });

  app.get("/health", (c) => c.json({ ok: true }));
  app.get("/api/v1/openapi.json", (c) => c.json(app.getOpenAPI31Document({ openapi: "3.1.0", info: { title: "TestDeck API", version: "0.1.0" } }) as never));
  app.get("/docs", (c) => c.html(`<!doctype html><html lang="en"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>TestDeck API</title></head><body><p id="docs-loading" style="font-family:system-ui;padding:2rem">Loading API docs… if this stays blank, the Scalar script (cdn.jsdelivr.net) may be blocked — the raw spec is at <a href="/api/v1/openapi.json">/api/v1/openapi.json</a>.</p><script id="api-reference" data-url="/api/v1/openapi.json"></script><script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference@1/dist/browser/standalone.js"></script><script>const _t=setInterval(()=>{if(document.querySelector('.scalar-app')){document.getElementById('docs-loading')?.remove();clearInterval(_t)}},200);setTimeout(()=>clearInterval(_t),15000);</script></body></html>`));

  // ---- MCP (Streamable HTTP, stateless, API-key auth) ----
  app.all("/mcp", async (c) => {
    const authz = c.req.header("authorization");
    if (!authz?.startsWith("Bearer ")) return c.json({ error: { code: "UNAUTHORIZED", message: "Bearer API key required for /mcp" } }, 401);
    const auth = await getAuth();
    if (!checkRateLimit(auth, `mcp:${tokenBucketKey(authz.slice(7)).slice(4)}`)) return c.json({ error: { code: "RATE_LIMITED", message: "Rate limit exceeded" } }, 429);
    const principal = principalFromKey(auth, authz.slice(7));
    if (!principal) return c.json({ error: { code: "UNAUTHORIZED", message: "Invalid or revoked API key" } }, 401);
    const ctx: Ctx = { db, sqlite, actor: principal.actor };
    const server = createMcpServer(ctx, { keyScopeApps: principal.keyRow?.scopeType === "apps" ? principal.keyRow.scopeIds : undefined, keyRow: principal.keyRow });
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await server.connect(transport);
    // Stateless: one fresh transport per request. Do NOT close() here — that
    // clears the SSE stream before the body is flushed.
    return await transport.handleRequest(c.req.raw);
  });

  // ---- Static frontend (SPA fallback) ----
  const webDist = (() => {
    const here = join(fileURLToPath(import.meta.url), "..");
    for (const cand of [join(here, "..", "web", "dist"), join(here, "..", "..", "web", "dist"), join(process.cwd(), "apps", "web", "dist")]) if (existsSync(cand)) return cand;
    return join(here, "..", "web", "dist");
  })();
  // The page must be revalidated on every load, or browsers keep showing the old
  // UI after a deploy. Hashed assets never change, so those cache forever. Keyed
  // on content type: a missing /assets/ file falls through to the HTML page.
  app.use("/*", async (c, next) => {
    await next();
    if (c.res.headers.get("content-type")?.startsWith("text/html")) c.res.headers.set("Cache-Control", "no-cache");
    else if (c.res.status === 200 && c.req.path.startsWith("/assets/")) c.res.headers.set("Cache-Control", "public, max-age=31536000, immutable");
  });
  app.use("/*", serveStatic({ root: webDist }));
  app.get("/*", (c) => {
    // Unknown API paths must not fall through to the SPA shell.
    if (c.req.path.startsWith("/api/")) return c.json({ error: { code: "NOT_FOUND", message: `No such route: ${c.req.path}` } }, 404);
    const index = join(webDist, "index.html");
    if (existsSync(index)) return c.html(readFileSync(index, "utf8"));
    return c.json({ error: { code: "NOT_FOUND", message: "Frontend not built yet" } }, 404);
  });
  void AppError;
  return app;
}
export type AppType = ReturnType<typeof createTestDeckApp>;
