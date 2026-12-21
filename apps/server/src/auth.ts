import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { newId, type DB, type SqliteDb } from "@testdeck/core";
import * as schema from "@testdeck/core";
import type { Actor } from "@testdeck/core";

export interface Principal {
  actor: Actor;
  kind: "user" | "key";
  keyId?: string;
  keyRow?: typeof schema.apiKeys.$inferSelect;
  sessionToken?: string;
}

export interface AuthState {
  db: DB; sqlite: SqliteDb;
  adminUsername: string;
  adminPasswordHash: string;
  secureCookie: boolean;
  rateLimit: Map<string, { count: number; windowStart: number }>;
  /** Failed admin logins per username (brute-force guard). */
  loginAttempts: Map<string, { failures: number; windowStart: number }>;
}

export async function createAuthState(db: DB, sqlite: SqliteDb): Promise<AuthState> {
  const username = process.env.ADMIN_USERNAME ?? "admin";
  // A password changed in Settings is persisted and wins over the env var.
  const stored = db.select().from(schema.adminCredentials).get();
  const envPassword = process.env.ADMIN_PASSWORD;
  if (!stored && (!envPassword || envPassword === "change-me")) {
    console.warn("[security] ADMIN_PASSWORD is unset or the default \"change-me\" — set a strong ADMIN_PASSWORD before exposing this server.");
  }
  const adminPasswordHash = stored?.passwordHash ?? await bcrypt.hash(envPassword ?? "change-me", 10);
  return {
    db, sqlite, adminUsername: stored?.username ?? username,
    adminPasswordHash,
    secureCookie: process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE !== "0",
    rateLimit: new Map(),
    loginAttempts: new Map(),
  };
}

/** Verify current password, store a new hash, and drop every other session. */
export async function changePassword(state: AuthState, currentPassword: string, newPassword: string, keepToken?: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!(await bcrypt.compare(currentPassword, state.adminPasswordHash))) return { ok: false, reason: "Current password is incorrect" };
  if (newPassword === currentPassword) return { ok: false, reason: "New password must be different" };
  const hash = await bcrypt.hash(newPassword, 10);
  const existing = state.db.select().from(schema.adminCredentials).get();
  if (existing) state.db.update(schema.adminCredentials).set({ passwordHash: hash, updatedAt: Date.now() }).where(eq(schema.adminCredentials.id, existing.id)).run();
  else state.db.insert(schema.adminCredentials).values({ id: newId("adm"), username: state.adminUsername, passwordHash: hash }).run();
  state.adminPasswordHash = hash;
  if (keepToken) state.db.delete(schema.sessions).where(eq(schema.sessions.tokenHash, hashToken(keepToken))).run();
  state.db.delete(schema.sessions).run();
  // Re-create the caller's session so changing the password doesn't log them out.
  if (keepToken) {
    state.db.insert(schema.sessions).values({ id: newId("ses"), tokenHash: hashToken(keepToken), username: state.adminUsername, expiresAt: Date.now() + 7 * 24 * 3600_000 }).run();
  }
  return { ok: true };
}

/** Rate-limit bucket for a raw API key: hash it, never use a token prefix. */
export const tokenBucketKey = (raw: string) => `key:${createHash("sha256").update(raw).digest("hex").slice(0, 16)}`;

export function checkRateLimit(state: AuthState, key: string, limit = 300, windowMs = 60_000): boolean {
  const now = Date.now();
  // Opportunistically prune expired buckets so fake keys can't grow the map.
  if (state.rateLimit.size > 1000) for (const [k, e] of state.rateLimit) if (now - e.windowStart > windowMs) state.rateLimit.delete(k);
  const entry = state.rateLimit.get(key);
  if (!entry || now - entry.windowStart > windowMs) { state.rateLimit.set(key, { count: 1, windowStart: now }); return true; }
  entry.count++;
  return entry.count <= limit;
}

const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

const LOGIN_WINDOW_MS = 5 * 60_000;
const LOGIN_MAX_FAILURES = 10;

export async function login(state: AuthState, username: string, password: string) {
  // Only the admin account can ever log in, so only its attempts are tracked:
  // tracking every username let anyone grow loginAttempts without bound.
  // The hash is still checked so a wrong username takes as long as a wrong password.
  if (username !== state.adminUsername) { await bcrypt.compare(password, state.adminPasswordHash); return null; }
  const key = username.toLowerCase();
  const attempt = state.loginAttempts.get(key);
  if (attempt && Date.now() - attempt.windowStart <= LOGIN_WINDOW_MS && attempt.failures >= LOGIN_MAX_FAILURES) return null;
  // Count the attempt BEFORE the slow hash check: counting afterwards let any
  // number of parallel guesses through. A success clears the count below.
  if (!attempt || Date.now() - attempt.windowStart > LOGIN_WINDOW_MS) state.loginAttempts.set(key, { failures: 1, windowStart: Date.now() });
  else attempt.failures++;
  const ok = username === state.adminUsername && (await bcrypt.compare(password, state.adminPasswordHash));
  if (!ok) return null;
  state.loginAttempts.delete(key);
  const token = randomBytes(32).toString("hex");
  state.db.insert(schema.sessions).values({ id: newId("ses"), tokenHash: hashToken(token), username, expiresAt: Date.now() + 7 * 24 * 3600_000 }).run();
  return token;
}
export function logout(state: AuthState, token: string | undefined) {
  if (token) state.db.delete(schema.sessions).where(eq(schema.sessions.tokenHash, hashToken(token))).run();
}
export function principalFromCookie(state: AuthState, cookieHeader: string | undefined): Principal | null {
  const token = parseCookies(cookieHeader).session;
  if (!token) return null;
  const row = state.db.select().from(schema.sessions).where(eq(schema.sessions.tokenHash, hashToken(token))).get();
  if (!row || row.expiresAt < Date.now()) return null;
  return { actor: { type: "user", name: row.username }, kind: "user", sessionToken: token };
}
export function principalFromKey(state: AuthState, raw: string): Principal | null {
  const row = state.db.select().from(schema.apiKeys).where(eq(schema.apiKeys.keyHash, hashToken(raw))).get();
  if (!row || row.revoked) return null;
  state.db.update(schema.apiKeys).set({ lastUsedAt: Date.now() }).where(eq(schema.apiKeys.id, row.id)).run();
  return { actor: { type: raw ? "agent" : "agent", name: row.name, keyId: row.id }, kind: "key", keyId: row.id, keyRow: row };
}
export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k) { try { out[k] = decodeURIComponent(v.join("=") ?? ""); } catch { out[k] = v.join("=") ?? ""; } }
  }
  return out;
}
export function sessionCookie(state: AuthState, token: string): string {
  return `session=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${7 * 24 * 3600}${state.secureCookie ? "; Secure" : ""}`;
}
export function clearCookie(state: AuthState): string {
  return `session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${state.secureCookie ? "; Secure" : ""}`;
}

const deny = (msg: string): never => { const e = new Error(msg); (e as { status?: number }).status = 403; throw e; };

/** Scope/permission enforcement for API-key principals. Admin sessions bypass.
 *  Refs may be ids or slugs (projects/apps) — resolve to ids before comparing,
 *  so a slug can't be used to bypass a scope check. Unknown refs are denied
 *  for scoped keys. A task is in scope only if every app it belongs to is. */
export function assertKeyAccess(principal: Principal, opts: { write?: boolean; projectId?: string; appId?: string; appIds?: string[]; targetId?: string; buildId?: string; taskId?: string; runId?: string; versionId?: string; db: DB; sqlite: SqliteDb }) {
  if (principal.kind === "user") return;
  const key = principal.keyRow!;
  if (opts.write && key.permission !== "write") deny("API key is read-only");
  if (key.scopeType === "all") return;

  const resolveProjectId = (ref: string) => opts.db.select().from(schema.projects).where(eq(schema.projects.id, ref)).get()
    ?? opts.db.select().from(schema.projects).where(eq(schema.projects.slug, ref)).get();
  // Resolve a project first so an app slug that repeats across projects
  // ("flutter" in two projects) can be disambiguated by that project.
  const projectRow = opts.projectId ? resolveProjectId(opts.projectId) : undefined;
  const resolveApp = (ref: string) => {
    const byId = opts.db.select().from(schema.apps).where(eq(schema.apps.id, ref)).get();
    if (byId) return byId;
    const bySlug = opts.db.select().from(schema.apps).where(eq(schema.apps.slug, ref)).all();
    if (projectRow) return bySlug.find((a) => a.projectId === projectRow.id);
    return bySlug.length === 1 ? bySlug[0] : undefined; // ambiguous slug: treat as unknown
  };
  const resolveTarget = (ref: string) => opts.db.select().from(schema.targets).where(eq(schema.targets.id, ref)).get();
  const appIdOfTarget = (id: string) => resolveTarget(id)?.appId;
  const appIdOfBuild = (id: string) => { const b = opts.db.select().from(schema.builds).where(eq(schema.builds.id, id)).get(); return b ? appIdOfTarget(b.targetId) : undefined; };
  const appIdOfRun = (id: string) => { const r = opts.db.select().from(schema.testRuns).where(eq(schema.testRuns.id, id)).get(); return r ? appIdOfBuild(r.buildId) : undefined; };

  let projectId: string | undefined;
  let appId: string | undefined;
  let taskAppIds: string[] | undefined;
  let explicitAppIds: string[] | undefined;
  if (opts.appIds?.length) {
    // Every explicitly named app must resolve and be in scope (apps scope);
    // the project check below uses the first resolved app's project.
    const resolved = opts.appIds.map((ref) => resolveApp(ref)?.id);
    if (resolved.some((id) => !id)) deny("Unknown app in scope check");
    explicitAppIds = resolved as string[];
    appId = explicitAppIds[0];
  }
  if (opts.projectId) projectId = resolveProjectId(opts.projectId)?.id;
  if (opts.appId) appId = resolveApp(opts.appId)?.id;
  if (!appId && opts.versionId) { const v = opts.db.select().from(schema.appVersions).where(eq(schema.appVersions.id, opts.versionId)).get(); if (v) appId = v.appId; }
  if (!appId && opts.targetId) appId = appIdOfTarget(opts.targetId);
  if (!appId && opts.buildId) appId = appIdOfBuild(opts.buildId);
  if (!appId && opts.runId) appId = appIdOfRun(opts.runId);
  if (opts.taskId) { taskAppIds = opts.db.select().from(schema.taskApps).where(eq(schema.taskApps.taskId, opts.taskId)).all().map((r) => r.appId); if (!appId && taskAppIds.length) appId = taskAppIds[0]; }
  if (!projectId && appId) projectId = resolveApp(appId)?.projectId;
  if (!projectId && taskAppIds?.length) projectId = resolveApp(taskAppIds[0]!)?.projectId;

  if (key.scopeType === "projects") {
    if (!projectId || !(key.scopeIds ?? []).includes(projectId)) deny("API key is not scoped to this project");
    return;
  }
  if (key.scopeType === "apps") {
    if (explicitAppIds) {
      if (!explicitAppIds.every((id) => (key.scopeIds ?? []).includes(id))) deny("API key is not scoped to this app");
    } else if (taskAppIds) {
      if (!taskAppIds.length || !taskAppIds.every((id) => (key.scopeIds ?? []).includes(id))) deny("API key is not scoped to this app");
    } else if (!appId || !(key.scopeIds ?? []).includes(appId)) deny("API key is not scoped to this app");
    return;
  }
  deny("API key has an invalid scope");
}

/** Does this key principal restrict visibility? ("all" and sessions do not.) */
export function keyIsScoped(principal: Principal): boolean {
  return principal.kind === "key" && !!principal.keyRow && principal.keyRow.scopeType !== "all";
}
