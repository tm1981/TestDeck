import { describe, expect, it, beforeEach } from "vitest";
import { createTestDeckApp } from "./app.js";
import { openMemoryDb, createProject as _cp, type Ctx } from "@testdeck/core";
import * as H from "@testdeck/core";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let app: ReturnType<typeof createTestDeckApp>;
let ctx: Ctx;
let projectId: string; let appId: string; let otherAppId: string;

beforeEach(async () => {
  process.env.DATABASE_PATH = ":memory:";
  process.env.ADMIN_USERNAME = "admin"; process.env.ADMIN_PASSWORD = "change-me";
  // createTestDeckApp opens its own :memory: db; seed via HTTP instead after login.
  app = createTestDeckApp();
  const login = await app.request("/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: "change-me" }) });
  expect(login.status).toBe(200);
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const mk = async (path: string, body: unknown) => {
    const r = await app.request(path, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body) });
    expect(r.status).toBe(201);
    return r.json();
  };
  const p: any = await mk("/api/v1/projects", { name: "P", slug: "p" });
  const a1: any = await mk(`/api/v1/projects/p/apps`, { name: "One", slug: "one" });
  const a2: any = await mk(`/api/v1/projects/p/apps`, { name: "Two", slug: "two" });
  projectId = p.id; appId = a1.id; otherAppId = a2.id;
  const tgt: any = await mk(`/api/v1/apps/${appId}/targets`, { platform: "Android", displayName: "Android" });
  await mk("/api/v1/apps/" + otherAppId + "/targets", { platform: "iOS", displayName: "iOS" });
  (globalThis as any).__cookie = cookie; (globalThis as any).__targetId = tgt.id;
});

const cookie = () => (globalThis as any).__cookie as string;
async function makeKey(name: string, scopeType: string, scopeIds: string[], permission: string) {
  const r = await app.request("/api/v1/api-keys", { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify({ name, scopeType, scopeIds, permission }) });
  expect(r.status).toBe(201);
  const body: any = await r.json();
  return body as { id: string; key: string };
}

describe("API auth", () => {
  it("requires auth", async () => {
    const r = await app.request("/api/v1/projects");
    expect(r.status).toBe(401);
  });
  it("read-only key cannot write", async () => {
    const k = await makeKey("ro", "all", [], "read");
    const r = await app.request("/api/v1/projects", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${k.key}` }, body: JSON.stringify({ name: "Nope" }) });
    expect(r.status).toBe(403);
    const ok = await app.request("/api/v1/projects", { headers: { authorization: `Bearer ${k.key}` } });
    expect(ok.status).toBe(200);
  });
  it("app-scoped key cannot touch other apps", async () => {
    const k = await makeKey("scoped", "apps", [appId], "write");
    const bad = await app.request(`/api/v1/apps/${otherAppId}/targets`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${k.key}` }, body: JSON.stringify({ platform: "Web", displayName: "Web" }) });
    expect(bad.status).toBe(403);
    const good = await app.request(`/api/v1/apps/${appId}/targets`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${k.key}` }, body: JSON.stringify({ platform: "Web", displayName: "Web" }) });
    expect(good.status).toBe(201);
  });
  it("revoked key is rejected immediately", async () => {
    const k = await makeKey("temp", "all", [], "write");
    expect((await app.request("/api/v1/projects", { headers: { authorization: `Bearer ${k.key}` } })).status).toBe(200);
    const del = await app.request(`/api/v1/api-keys/${k.id}`, { method: "DELETE", headers: { cookie: cookie() } });
    expect(del.status).toBe(200);
    expect((await app.request("/api/v1/projects", { headers: { authorization: `Bearer ${k.key}` } })).status).toBe(401);
  });
  it("admin can change password; old password then fails, new one works", async () => {
    const bad = await app.request("/api/v1/auth/change-password", { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify({ currentPassword: "wrong", newPassword: "new-secret-1" }) });
    expect(bad.status).toBe(401);
    const ok = await app.request("/api/v1/auth/change-password", { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify({ currentPassword: "change-me", newPassword: "new-secret-1" }) });
    expect(ok.status).toBe(200);
    // Current session survives the change.
    expect((await app.request("/api/v1/auth/me", { headers: { cookie: cookie() } })).status).toBe(200);
    const oldLogin = await app.request("/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: "change-me" }) });
    expect(oldLogin.status).toBe(401);
    const newLogin = await app.request("/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: "new-secret-1" }) });
    expect(newLogin.status).toBe(200);
  });
  it("duplicate app slugs in different projects resolve by project", async () => {
    // beforeEach already created project `p` with app slug `one`.
    const q: any = await (async () => {
      const r = await app.request("/api/v1/projects", { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify({ name: "Q", slug: "q" }) });
      expect(r.status).toBe(201); return r.json();
    })();
    const qApp: any = await (async () => {
      const r = await app.request("/api/v1/projects/q/apps", { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify({ name: "One Q", slug: "one" }) });
      expect(r.status).toBe(201); return r.json();
    })();
    const tmFlutter = await (await app.request("/api/v1/projects/p/apps/one", { headers: { cookie: cookie() } })).json();
    const qFlutter = await (await app.request("/api/v1/projects/q/apps/one", { headers: { cookie: cookie() } })).json();
    expect(tmFlutter.id).toBe(appId);
    expect(qFlutter.id).toBe(qApp.id);
    expect(qFlutter.projectId).toBe(q.id);
    // By slug alone, `one` is now ambiguous and must not silently pick one.
    expect((await app.request("/api/v1/apps/one", { headers: { cookie: cookie() } })).status).toBe(404);
    // Tree latestBuild must be camelCase (buildNumber, not undefined).
    const b: any = await (async () => {
      const r = await app.request("/api/v1/builds", { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify({ target: (globalThis as any).__targetId, version: "9.9", buildNumber: "42", channel: "beta" }) });
      expect(r.status).toBe(201); return r.json();
    })();
    const tree: any[] = await (await app.request("/api/v1/tree", { headers: { cookie: cookie() } })).json();
    const target = tree.flatMap((p: any) => p.apps.flatMap((a: any) => a.targets)).find((t: any) => t.id === (globalThis as any).__targetId);
    expect(target.latestBuild.buildNumber).toBe("42");
    expect(target.latestBuild.version).toBe("9.9");
    expect(b.build.id).toBeDefined();
  });
  it("scoped key with no scope ids is rejected", async () => {
    const r = await app.request("/api/v1/api-keys", { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify({ name: "useless", scopeType: "apps", scopeIds: [], permission: "write" }) });
    expect(r.status).toBe(400);
    const ok = await app.request("/api/v1/api-keys", { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify({ name: "scoped-ok", scopeType: "apps", scopeIds: [appId], permission: "write" }) });
    expect(ok.status).toBe(201);
  });

  it("scoped read-only key cannot read or write outside its app", async () => {
    const k = await makeKey("scoped-ro", "apps", [appId], "read");
    const auth = { authorization: `Bearer ${k.key}` };
    // Other app is denied; own app is allowed.
    expect((await app.request(`/api/v1/apps/${otherAppId}`, { headers: auth })).status).toBe(403);
    expect((await app.request(`/api/v1/apps/${appId}`, { headers: auth })).status).toBe(200);
    // List endpoints are filtered, not leaked.
    const tree: any[] = await (await app.request("/api/v1/tree", { headers: auth })).json();
    expect(tree.flatMap((p: any) => p.apps.map((a: any) => a.id))).toEqual([appId]);
    const projects: any[] = await (await app.request("/api/v1/projects", { headers: auth })).json();
    expect(projects.map((p: any) => p.id)).toEqual([projectId]);
    const tasks: any = await (await app.request("/api/v1/tasks", { headers: auth })).json();
    expect(tasks.items.every((t: any) => t.appIds.includes(appId))).toBe(true);
    // Full-database export and import are closed to scoped keys.
    expect((await app.request("/api/v1/export", { headers: auth })).status).toBe(403);
    expect((await app.request("/api/v1/import", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${k.key}` }, body: JSON.stringify({}) })).status).toBe(403);
  });

  it("login is rate-limited after repeated failures", async () => {
    for (let i = 0; i < 10; i++) {
      const r = await app.request("/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: "wrong" }) });
      expect(r.status).toBe(401);
    }
    // Even the correct password is refused inside the lockout window.
    const r = await app.request("/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: "change-me" }) });
    expect(r.status).toBe(401);
  });

  it("MCP enforces key scope and read-only permission", async () => {
    const ro = await makeKey("mcp-ro", "all", [], "read");
    const scoped = await makeKey("mcp-scoped", "apps", [appId], "write");
    const call = async (key: string, name: string, args: any) => {
      const r = await app.request("/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}`, accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
      const text = await r.text();
      return JSON.parse(text.split("\n").find((l) => l.startsWith("data:"))?.slice(5) ?? text);
    };
    // Read-only key cannot create a task via MCP.
    const denied = await call(ro.key, "create_test_task", { project: "p", apps: [appId], title: "Should not be created" });
    expect(denied.result.isError).toBe(true);
    // App-scoped write key cannot create a task for the other app.
    const denied2 = await call(scoped.key, "create_test_task", { project: "p", apps: [otherAppId], title: "Should not be created" });
    expect(denied2.result.isError).toBe(true);
    // Scoped key sees only its app in list_projects.
    const listed = JSON.parse((await call(scoped.key, "list_projects", {})).result.content[0].text);
    expect(listed.flatMap((p: any) => p.apps.map((a: any) => a.id))).toEqual([appId]);
  });

  it("MCP apps-scoped key can create/find/list within its own app", async () => {
    const k = await makeKey("mcp-app-scoped", "apps", [appId], "write");
    const call = async (name: string, args: any) => {
      const r = await app.request("/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${k.key}`, accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
      const text = await r.text();
      return JSON.parse(text.split("\n").find((l) => l.startsWith("data:"))?.slice(5) ?? text);
    };
    const sim = await call("find_similar_tasks", { project: "p", text: "Scoped login check" });
    expect(sim.result.isError).toBeFalsy();
    const created = await call("create_test_task", { project: "p", apps: [appId], title: "Scoped login check", steps: ["Open app"], expected: "Logged in" });
    expect(created.result.isError).toBeFalsy();
    expect(JSON.parse(created.result.content[0].text).task.id).toBeTruthy();
    const listed = await call("list_tasks", { project: "p" });
    expect(listed.result.isError).toBeFalsy();
    const ids = JSON.parse(listed.result.content[0].text).items.map((t: any) => t.id);
    expect(ids).toContain(JSON.parse(created.result.content[0].text).task.id);
    // Still denied for the other app.
    const denied = await call("create_test_task", { project: "p", apps: [otherAppId], title: "Not mine" });
    expect(denied.result.isError).toBe(true);
    // Ambiguous slug + project context resolves to this key's app.
    const bySlug = await call("list_tasks", { project: "p", app: "one" });
    expect(bySlug.result.isError).toBeFalsy();
    expect(JSON.parse(bySlug.result.content[0].text).items.length).toBeGreaterThan(0);
    // App from a different project must not silently return an empty list.
    const q: any = await (await app.request("/api/v1/projects", { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify({ name: "Q2", slug: "q2" }) })).json();
    const qApp: any = await (await app.request(`/api/v1/projects/q2/apps`, { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify({ name: "Other", slug: "other" }) })).json();
    const mismatch = await app.request("/api/v1/tasks?project=p&app=" + qApp.id, { headers: { "content-type": "application/json", cookie: cookie() } });
    expect(mismatch.status).toBe(404);
  });

  it("app-scoped list is scoped before the page limit (REST + MCP)", async () => {
    const mineRes = await app.request("/api/v1/tasks", { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify({ project: "p", apps: [appId], title: "Scoped older task", checkDuplicate: false }) });
    expect(mineRes.status).toBe(201);
    const mine: any = await mineRes.json();
    // Distinct single-word titles (numbered titles trip the duplicate guard).
    const words = [...new Set("alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november oscar papa quebec romeo sierra tango uniform victor whiskey xray yankee zulu amber beacon cedar dune ember falcon granite harbor ivory juniper kettle lagoon maple nectar onyx pebble quartz quiver solar tundra umbra velvet willow xenon yellow zinc arcade bridge canyon daisy garnet horizon inlet jasmine koala lantern meadow noble orchid".split(" "))];
    for (const w of words) {
      const r = await app.request("/api/v1/tasks", { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify({ project: "p", apps: [otherAppId], title: w }) });
      expect(r.status).toBe(201);
    }
    const k = await makeKey("scope-limit", "apps", [appId], "read");
    const listed: any = await (await app.request("/api/v1/tasks?project=p&limit=50", { headers: { authorization: `Bearer ${k.key}` } })).json();
    expect(listed.total).toBe(1);
    expect(listed.items.map((t: any) => t.id)).toEqual([mine.task.id]);
    const mcpRes = await app.request("/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${k.key}`, accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_tasks", arguments: { project: "p", limit: 50 } } }) });
    const mcpJson = JSON.parse((await mcpRes.text()).split("\n").find((l) => l.startsWith("data:"))!.slice(5));
    const mcpListed = JSON.parse(mcpJson.result.content[0].text);
    expect(mcpListed.total).toBe(1);
    expect(mcpListed.items.map((t: any) => t.id)).toEqual([mine.task.id]);
  });

  it("app-scoped create/bulk/MCP never leak another app's duplicate task", async () => {
    const adminCreate = async (apps: string[], title: string, description: string) => {
      const r = await app.request("/api/v1/tasks", { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify({ project: "p", apps, title, description, checkDuplicate: false }) });
      expect(r.status).toBe(201); return r.json();
    };
    await adminCreate([otherAppId], "Shared title secret", "SECRET-DESC");
    const k = await makeKey("no-leak", "apps", [appId], "write");
    const auth = { "content-type": "application/json", authorization: `Bearer ${k.key}` };
    const single = await app.request("/api/v1/tasks", { method: "POST", headers: auth, body: JSON.stringify({ project: "p", apps: [appId], title: "Shared title secret", description: "mine" }) });
    expect(single.status).toBe(201);
    const singleJson: any = await single.json();
    expect(singleJson.duplicate).toBe(false);
    expect(singleJson.task.description).toBe("mine");
    await adminCreate([otherAppId], "Bulkonly zebra quokka", "BULK-SECRET");
    const bulk = await app.request("/api/v1/tasks/bulk", { method: "POST", headers: auth, body: JSON.stringify({ project: "p", tasks: [{ apps: [appId], title: "Bulkonly zebra quokka", description: "bulk mine" }] }) });
    expect(bulk.status).toBe(201);
    const bulkJson: any = await bulk.json();
    expect(bulkJson.created).toHaveLength(1);
    expect(bulkJson.duplicates).toHaveLength(0);
    expect(bulkJson.created[0].description).toBe("bulk mine");
    const call = async (name: string, args: any) => {
      const r = await app.request("/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${k.key}`, accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
      return JSON.parse((await r.text()).split("\n").find((l) => l.startsWith("data:"))!.slice(5));
    };
    await adminCreate([otherAppId], "Mcpunique walrus penguin", "MCP-SECRET");
    const mcpSingle = await call("create_test_task", { project: "p", apps: [appId], title: "Mcpunique walrus penguin", description: "mcp mine" });
    expect(mcpSingle.result.isError).toBeFalsy();
    expect(JSON.parse(mcpSingle.result.content[0].text).task.description).toBe("mcp mine");
    await adminCreate([otherAppId], "Mcpoonly foxglove hedgehog", "MCP-BULK-SECRET");
    const mcpBulk = await call("create_test_tasks_bulk", { project: "p", tasks: [{ apps: [appId], title: "Mcpoonly foxglove hedgehog", description: "mcp bulk mine" }] });
    const mcpBulkJson = JSON.parse(mcpBulk.result.content[0].text);
    expect(mcpBulkJson.created).toHaveLength(1);
    expect(mcpBulkJson.duplicates).toHaveLength(0);
    expect(mcpBulkJson.created[0].description).toBe("mcp bulk mine");
  });

  it("MCP get_summary resolves an ambiguous app slug within the given project", async () => {
    const projRes = await app.request("/api/v1/projects", { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify({ name: "Q slug", slug: "q-slug" }) });
    expect(projRes.status).toBe(201);
    const qApp2: any = await (await app.request("/api/v1/projects/q-slug/apps", { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify({ name: "One Q", slug: "one" }) })).json();
    expect(qApp2.id).not.toBe(appId);
    const k = await makeKey("summary-slug", "apps", [appId], "read");
    const call = async (name: string, args: any) => {
      const r = await app.request("/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${k.key}`, accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
      return JSON.parse((await r.text()).split("\n").find((l) => l.startsWith("data:"))!.slice(5));
    };
    const withProject = await call("get_summary", { project: "p", app: "one" });
    expect(withProject.result.isError).toBeFalsy();
    expect(JSON.parse(withProject.result.content[0].text).app.id).toBe(appId);
    const ambiguous = await call("get_summary", { app: "one" });
    expect(ambiguous.result.isError).toBe(true);
  });

  it("status filters are scoped to the latest build, and deliberate todo resets stick", async () => {
    const taskRes = await app.request("/api/v1/tasks", { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify({ project: "p", apps: [appId], title: "Latest build status" }) });
    expect(taskRes.status).toBe(201);
    const taskId = (await taskRes.json()).task.id;
    const mkBuild = async (n: string) => {
      const r = await app.request("/api/v1/builds", { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify({ target: (globalThis as any).__targetId, version: "1", buildNumber: n, startRun: "all" }) });
      expect(r.status).toBe(201); return r.json();
    };
    const record = async (runId: string, status: string) => {
      const r = await app.request(`/api/v1/runs/${runId}/results`, { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify({ task: taskId, status }) });
      expect(r.status).toBe(200);
    };
    const b1: any = await mkBuild("1");
    await record(b1.run.id, "passed");
    let todo: any = await (await app.request(`/api/v1/tasks?project=p&status=todo`, { headers: { cookie: cookie() } })).json();
    expect(todo.items.map((t: any) => t.id)).not.toContain(taskId);
    // Build 2 (with a run) makes the task untested again.
    const b2: any = await mkBuild("2");
    todo = await (await app.request(`/api/v1/tasks?project=p&status=todo`, { headers: { cookie: cookie() } })).json();
    expect(todo.items.map((t: any) => t.id)).toContain(taskId);
    await record(b2.run.id, "failed");
    await record(b2.run.id, "todo"); // deliberate reset
    const checklist: any = await (await app.request(`/api/v1/targets/${(globalThis as any).__targetId}/checklist`, { headers: { cookie: cookie() } })).json();
    expect(checklist.items.find((i: any) => i.id === taskId)?.status).toBe("todo");
  });

  it("undo restores the previous result, within the key's scope", async () => {
    const send = (path: string, body: unknown, auth: Record<string, string> = { cookie: cookie() }) =>
      app.request(path, { method: "POST", headers: { "content-type": "application/json", ...auth }, body: JSON.stringify(body) });
    const targetId = (globalThis as any).__targetId;
    const taskId = (await (await send("/api/v1/tasks", { project: "p", apps: [appId], title: "Undo over REST" })).json() as any).task.id;
    await send(`/api/v1/targets/${targetId}/results`, { task: taskId, status: "passed", note: "fine" });
    const { result }: any = await (await send(`/api/v1/targets/${targetId}/results`, { task: taskId, status: "failed", note: "oops" })).json();
    const url = `/api/v1/runs/${result.runId}/results/${taskId}/undo`;
    const outside = await makeKey("undo-outside", "apps", [otherAppId], "write");
    const readOnly = await makeKey("undo-read", "all", [], "read");
    for (const k of [outside, readOnly]) expect((await send(url, { updatedAt: result.updatedAt }, { authorization: `Bearer ${k.key}` })).status).toBe(403);
    expect((await send(url, {})).status).toBe(400);
    expect((await send(url, { updatedAt: result.updatedAt - 1 })).status).toBe(409);
    const undone = await send(url, { updatedAt: result.updatedAt });
    expect(undone.status).toBe(200);
    expect(await undone.json()).toMatchObject({ status: "passed", note: "fine" });
    expect((await send(url, { updatedAt: result.updatedAt })).status).toBe(409);
  });

  it("todo filter and MCP open-tasks stay open until every platform is tested", async () => {
    const ios: any = await (await app.request(`/api/v1/apps/${appId}/targets`, { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify({ platform: "iOS", displayName: "iOS" }) })).json();
    const taskRes = await app.request("/api/v1/tasks", { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify({ project: "p", apps: [appId], title: "All platforms task" }) });
    expect(taskRes.status).toBe(201);
    const taskId = (await taskRes.json()).task.id;
    const mkBuild = async (target: string, n: string) => {
      const r = await app.request("/api/v1/builds", { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify({ target, version: "1", buildNumber: n, startRun: "all" }) });
      expect(r.status).toBe(201); return r.json();
    };
    const record = async (runId: string, status: string) => {
      const r = await app.request(`/api/v1/runs/${runId}/results`, { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify({ task: taskId, status }) });
      expect(r.status).toBe(200);
    };
    const k = await makeKey("open-tasks", "all", [], "read");
    const openTasks = async () => {
      const r = await app.request("/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${k.key}`, accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "resources/read", params: { uri: `testdeck://apps/${appId}/open-tasks` } }) });
      const parsed = JSON.parse((await r.text()).split("\n").find((l) => l.startsWith("data:"))!.slice(5));
      expect(parsed.result).toBeTruthy();
      return JSON.parse(parsed.result.contents[0].text).map((t: any) => t.id);
    };
    const androidBuild: any = await mkBuild((globalThis as any).__targetId, "1");
    await record(androidBuild.run.id, "passed");
    // Passed on Android only: still open for iOS.
    const todo: any = await (await app.request(`/api/v1/tasks?project=p&status=todo`, { headers: { cookie: cookie() } })).json();
    expect(todo.items.map((t: any) => t.id)).toContain(taskId);
    expect(await openTasks()).toContain(taskId);
    const iosBuild: any = await mkBuild(ios.id, "1");
    await record(iosBuild.run.id, "passed");
    const todoAfter: any = await (await app.request(`/api/v1/tasks?project=p&status=todo`, { headers: { cookie: cookie() } })).json();
    expect(todoAfter.items.map((t: any) => t.id)).not.toContain(taskId);
    expect(await openTasks()).not.toContain(taskId);
  });

  it("MCP open-tasks hides tasks shared with an app outside an apps-scoped key", async () => {
    const post = async (path: string, body: unknown) => {
      const r = await app.request(path, { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify(body) });
      expect(r.ok).toBe(true); return r.json() as any;
    };
    const other: any = await post("/api/v1/projects/p/apps", { name: "Other app" });
    await post(`/api/v1/apps/${other.id}/targets`, { platform: "iOS", displayName: "Other iOS" });
    const own = (await post("/api/v1/tasks", { project: "p", apps: [appId], title: "Only in my app" })).task.id;
    const shared = (await post("/api/v1/tasks", { project: "p", apps: [appId, other.id], title: "Shared with another app" })).task.id;
    const read = async (key: string) => {
      const r = await app.request("/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}`, accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "resources/read", params: { uri: `testdeck://apps/${appId}/open-tasks` } }) });
      const parsed = JSON.parse((await r.text()).split("\n").find((l) => l.startsWith("data:"))!.slice(5));
      return JSON.parse(parsed.result.contents[0].text).map((x: any) => x.id) as string[];
    };
    const scoped = await read((await makeKey("apps-scoped", "apps", [appId], "read")).key);
    expect(scoped).toContain(own);
    expect(scoped).not.toContain(shared);
    expect(await read((await makeKey("all-scope", "all", [], "read")).key)).toContain(shared);
  });

  it("failed logins for unknown usernames are not tracked", async () => {
    for (let i = 0; i < 25; i++) {
      const r = await app.request("/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: `nobody-${i}`, password: "wrong" }) });
      expect(r.status).toBe(401);
    }
    // The real admin is unaffected by failures under other usernames.
    const r = await app.request("/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: "change-me" }) });
    expect(r.status).toBe(200);
  });

  it("MCP open-tasks finds an old open task behind 200+ newer finished ones", async () => {
    const targetId = (globalThis as any).__targetId;
    const post = async (path: string, body: unknown) => {
      const r = await app.request(path, { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify(body) });
      expect(r.ok).toBe(true); return r.json() as any;
    };
    const old = (await post("/api/v1/tasks", { project: "p", apps: [appId], title: "Oldest open task" })).task.id;
    await new Promise((r) => setTimeout(r, 5));
    const newer: string[] = [];
    for (let b = 0; b < 3; b++) {
      // Distinct random titles: the duplicate guard must not merge them.
      const tasks = Array.from({ length: 70 }, () => ({ apps: [appId], title: Array.from({ length: 4 }, () => crypto.randomUUID().replaceAll("-", "")).join(" ") }));
      const r = await post("/api/v1/tasks/bulk", { project: "p", tasks });
      newer.push(...r.created.map((t: any) => t.id));
    }
    expect(newer.length).toBeGreaterThan(200);
    const { run } = await post("/api/v1/builds", { target: targetId, version: "1", buildNumber: "1", startRun: "all" });
    for (const task of newer) await post(`/api/v1/runs/${run.id}/results`, { task, status: "passed" });
    const k = await makeKey("open-tasks-page", "all", [], "read");
    const r = await app.request("/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${k.key}`, accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "resources/read", params: { uri: `testdeck://apps/${appId}/open-tasks` } }) });
    const parsed = JSON.parse((await r.text()).split("\n").find((l) => l.startsWith("data:"))!.slice(5));
    expect(JSON.parse(parsed.result.contents[0].text).map((t: any) => t.id)).toEqual([old]);
  });

  const send = (method: string, path: string, body?: unknown) => app.request(path, { method, headers: { "content-type": "application/json", cookie: cookie() }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

  it("parallel wrong guesses cannot get past the login limit", async () => {
    const guess = (password: string) => app.request("/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password }) });
    const results = await Promise.all([...Array.from({ length: 20 }, () => guess("wrong")), guess("change-me")]);
    expect(results.map((r) => r.status)).toEqual(Array(21).fill(401));
  });
  it("a successful login clears earlier failures", async () => {
    const guess = (password: string) => app.request("/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password }) });
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 9; i++) expect((await guess("wrong")).status).toBe(401);
      expect((await guess("change-me")).status).toBe(200);
    }
  });
  it("/auth/me never returns the session token or key hash", async () => {
    const session = await (await send("GET", "/api/v1/auth/me")).text();
    expect(JSON.parse(session).principal).toMatchObject({ kind: "user", actor: { name: "admin" } });
    expect(session).not.toContain(decodeURIComponent(cookie().split("=")[1]!));
    expect(session).not.toContain("sessionToken");
    const k = await makeKey("me", "apps", [appId], "read");
    const key: any = await (await app.request("/api/v1/auth/me", { headers: { authorization: `Bearer ${k.key}` } })).json();
    expect(key.principal.keyRow).toMatchObject({ name: "me", permission: "read", scopeIds: [appId] });
    expect(key.principal.keyRow).not.toHaveProperty("keyHash");
  });
  it("archived=false lists active tasks, archived=true archived ones", async () => {
    const mk = async (title: string) => ((await (await send("POST", "/api/v1/tasks", { project: "p", apps: [appId], title })).json()) as any).task.id;
    const active = await mk("Active playback"); const old = await mk("Retired settings");
    await send("PATCH", `/api/v1/tasks/${old}`, { archived: true });
    const ids = async (q: string) => ((await (await send("GET", `/api/v1/tasks${q}`)).json()) as any).items.map((t: any) => t.id);
    expect(await ids("")).toEqual([active]);
    expect(await ids("?archived=false")).toEqual([active]);
    expect(await ids("?archived=true")).toEqual([old]);
    expect((await send("GET", "/api/v1/tasks?archived=maybe")).status).toBe(400);
  });
  it("path-based build never lands on another project's app", async () => {
    await send("POST", "/api/v1/projects", { name: "Q", slug: "q" });
    const r = await send("POST", "/api/v1/projects/q/apps/one/targets/Android/builds", { version: "1", buildNumber: "1" });
    expect(r.status).toBe(404);
    const byId = await send("POST", `/api/v1/projects/q/apps/${appId}/targets/Android/builds`, { version: "1", buildNumber: "1" });
    expect(byId.status).toBe(404);
    expect((await send("POST", "/api/v1/projects/p/apps/one/targets/Android/builds", { version: "1", buildNumber: "1" })).status).toBe(201);
  });
  it("project- and app-scoped keys can read latest-run in scope only", async () => {
    const targetId = (globalThis as any).__targetId;
    const q: any = await (await send("POST", "/api/v1/projects", { name: "Q", slug: "q" })).json();
    const read = async (scopeType: string, scopeIds: string[]) => {
      const k = await makeKey("latest-run", scopeType, scopeIds, "read");
      const r = await app.request("/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${k.key}`, accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "resources/read", params: { uri: `testdeck://targets/${targetId}/latest-run` } }) });
      return !!JSON.parse((await r.text()).split("\n").find((l) => l.startsWith("data:"))!.slice(5)).result;
    };
    expect(await read("projects", [projectId])).toBe(true);
    expect(await read("apps", [appId])).toBe(true);
    expect(await read("projects", [q.id])).toBe(false);
    expect(await read("apps", [otherAppId])).toBe(false);
  });
  it("backup works from a folder without .data", async () => {
    const dir = mkdtempSync(join(tmpdir(), "testdeck-backup-test-"));
    const previous = process.cwd();
    try {
      process.chdir(dir);
      const r = await app.request("/api/v1/admin/backup", { headers: { cookie: cookie() } });
      expect(r.status).toBe(200);
      expect(Buffer.from(await r.arrayBuffer()).subarray(0, 15).toString()).toBe("SQLite format 3");
      // No copy is left behind on the server.
      expect(readdirSync(tmpdir()).filter((n) => /^testdeck-backup-\d+\.db$/.test(n))).toEqual([]);
    } finally { process.chdir(previous); rmSync(dir, { recursive: true, force: true }); }
  });
  it("missing or invalid bodies get a clear 400", async () => {
    const empty = await app.request("/api/v1/auth/login", { method: "POST" });
    expect(empty.status).toBe(400);
    const bad: any = await (await app.request("/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin" }) })).json();
    expect(bad.error.code).toBe("VALIDATION");
    expect(bad.error.message).toContain("password");
    // A run may still be started without a body (defaults to all tasks).
    const { build }: any = await (await send("POST", "/api/v1/builds", { target: (globalThis as any).__targetId, version: "1", buildNumber: "1" })).json();
    expect((await app.request(`/api/v1/builds/${build.id}/runs`, { method: "POST", headers: { cookie: cookie() } })).status).toBe(201);
  });

  it("a partial PATCH keeps every field it does not mention", async () => {
    const p: any = await (await send("POST", "/api/v1/projects", { name: "Keep", slug: "keep", description: "Kept text", color: "#123456", icon: "🧪" })).json();
    expect(await (await send("PATCH", `/api/v1/projects/${p.id}`, { name: "Renamed" })).json()).toMatchObject({ name: "Renamed", description: "Kept text", color: "#123456", icon: "🧪" });
    const a: any = await (await send("POST", "/api/v1/projects/keep/apps", { name: "A", tech: "Flutter", color: "#654321" })).json();
    expect(await (await send("PATCH", `/api/v1/apps/${a.id}`, { name: "B" })).json()).toMatchObject({ name: "B", tech: "Flutter", color: "#654321" });
    const tg: any = await (await send("POST", `/api/v1/apps/${a.id}/targets`, { platform: "Web", displayName: "Web", distributionNotes: "Notes" })).json();
    expect(await (await send("PATCH", `/api/v1/targets/${tg.id}`, { displayName: "Web 2" })).json()).toMatchObject({ displayName: "Web 2", distributionNotes: "Notes" });
    const v: any = await (await send("POST", `/api/v1/apps/${a.id}/versions`, { name: "1.0", status: "testing", notes: "Beta" })).json();
    expect(await (await send("PATCH", `/api/v1/versions/${v.id}`, { name: "1.1" })).json()).toMatchObject({ name: "1.1", status: "testing", notes: "Beta" });
  });

  it("bulk limit >100 rejected", async () => {
    const r = await app.request("/api/v1/tasks/bulk", { method: "POST", headers: { "content-type": "application/json", cookie: cookie() }, body: JSON.stringify({ project: "p", tasks: Array.from({ length: 101 }, () => ({ apps: [appId], title: "x" })) }) });
    expect(r.status).toBe(400);
  });
  it("MCP tools end-to-end via HTTP: list, register_build, start run, record, status", async () => {
    const k = await makeKey("mcp-agent", "all", [], "write");
    const call = async (name: string, args: any) => {
      const r = await app.request("/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${k.key}`, accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
      const text = await r.text();
      const line = text.split("\n").find((l) => l.startsWith("data:"))?.slice(5) ?? text;
      return JSON.parse(line);
    };
    const projects = await call("list_projects", {});
    expect(JSON.stringify(projects)).toContain("P");
    const sim = await call("find_similar_tasks", { project: "p", text: "Sign in with email and password" });
    expect(JSON.stringify(sim)).toContain("duplicate");
    const created = await call("create_test_task", { project: "p", apps: [appId], title: "Sign in with email and password", steps: ["Open app"], expected: "Logged in" });
    const taskId = JSON.parse(created.result.content[0].text).task.id;
    const build = await call("register_build", { target: (globalThis as any).__targetId, version: "1.0", buildNumber: "1", channel: "beta", startRun: "all" });
    const buildJson = JSON.parse(build.result.content[0].text);
    const run = await call("start_test_run", { build: buildJson.build.id, filter: "all" });
    const runJson = JSON.parse(run.result.content[0].text);
    expect(runJson.results.length).toBeGreaterThanOrEqual(1);
    await call("record_result", { run: runJson.id, task: taskId, status: "passed" });
    const status = await call("get_run_status", { run: runJson.id });
    expect(JSON.parse(status.result.content[0].text).counts.passed).toBe(1);
  });
});

// Needs a built frontend; the path matches the lookup in app.ts.
const webDist = join(import.meta.dirname, "..", "..", "web", "dist");
describe.skipIf(!existsSync(webDist))("frontend caching", () => {
  it("revalidates the page but caches hashed assets", async () => {
    for (const path of ["/", "/projects/p", "/assets/gone-after-deploy.js"]) {
      const r = await app.request(path);
      expect(r.headers.get("content-type")).toMatch("text/html");
      expect(r.headers.get("cache-control")).toBe("no-cache");
    }
    const asset = readdirSync(join(webDist, "assets")).find((f) => f.endsWith(".js"))!;
    const r = await app.request(`/assets/${asset}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toContain("immutable");
  });
});
