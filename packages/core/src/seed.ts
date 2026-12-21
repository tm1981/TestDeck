import { existsSync, unlinkSync } from "node:fs";
import { openDb } from "./db/client.js";
import type { Ctx } from "./services/common.js";
import { userActor } from "./utils.js";
import * as H from "./services/hierarchy.js";
import * as T from "./services/tasks.js";
import * as B from "./services/BuildsRuns.js";
import * as M from "./services/misc.js";

// Default to the repo-root DB (packages/core/src/seed.ts → ../../..), not cwd.
const path = process.env.DATABASE_PATH ?? new URL("../../../.data/testdeck.db", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
if (process.env.FORCE_SEED === "1" && existsSync(path)) { for (const s of ["", "-wal", "-shm"]) try { unlinkSync(path + s); } catch { /* ignore */ } }
const { sqlite, db } = openDb(path);
const ctx: Ctx = { db, sqlite, actor: userActor("admin") };

if (((sqlite.prepare("SELECT COUNT(*) c FROM projects").get() as { c: number }).c ?? 0) > 0) {
  console.log("Seed skipped: projects already exist (set FORCE_SEED=1 to reseed).");
  process.exit(0);
}

function mkTask(project: string, apps: string[], title: string, opts: { description?: string; steps?: string[]; expected?: string; tags?: string[]; priority?: string; type?: string; refs?: string[]; source?: string; targets?: string[] } = {}) {
  return T.createTask(ctx, { project, apps, title, description: opts.description ?? `Test: ${title}`, steps: opts.steps ?? ["Open the app", "Perform the action", "Verify the result"], expected: opts.expected ?? "The feature works as expected on every target in scope.", tags: opts.tags ?? [], priority: opts.priority ?? "medium", type: opts.type ?? "manual", refs: opts.refs ?? [], source: opts.source, targets: opts.targets }, { allowDuplicate: true }).task;
}
function targetId(appSlug: string, platform: string, project: string) {
  const app = H.listApps(ctx, project).find((a) => a.slug === appSlug)!;
  return H.listTargets(ctx, app.id).find((x) => x.platform === platform)!.id;
}
function fillRun(runId: string, decide: (title: string, idx: number) => string | null) {
  const run = B.getRun(ctx, runId);
  run.results.forEach((r, i) => {
    const status = decide(r.task?.title ?? "", i);
    if (status && status !== "todo") B.recordResult(ctx, runId, { task: r.taskId, status, note: status === "failed" ? "Seeded failure — investigate before release." : "" });
  });
  return run;
}

// Demo data. All projects, apps and companies here are fictional.

// ---------- Nimbus Player (a video streaming app on phones, desktop and TVs) ----------
const np = H.createProject(ctx, { name: "Nimbus Player", slug: "nimbus-player", description: "Demo: a video streaming app — Flutter (Android/iOS/Windows), plus Samsung and LG TV apps.", color: "#f59e0b", icon: "📺" });
const flutter = H.createApp(ctx, np.slug, { name: "Flutter", slug: "flutter", tech: "Flutter / Dart", repoUrl: "https://example.com/nimbus-player-flutter", color: "#38bdf8" });
const tizen = H.createApp(ctx, np.slug, { name: "Tizen", slug: "tizen", tech: "Tizen / Web", repoUrl: "https://example.com/nimbus-player-tizen", color: "#22c55e" });
const webos = H.createApp(ctx, np.slug, { name: "webOS", slug: "webos", tech: "webOS / JavaScript", repoUrl: "https://example.com/nimbus-player-webos", color: "#a78bfa" });
H.createVersion(ctx, flutter.id, { name: "2.3.0", status: "testing", notes: "Picture-in-picture improvements, program guide refresh" });
H.createVersion(ctx, flutter.id, { name: "2.2.0", status: "released" });
H.createVersion(ctx, tizen.id, { name: "2.3.0", status: "testing" });
H.createVersion(ctx, webos.id, { name: "2.3.0", status: "testing" });

H.createTarget(ctx, flutter.id, { platform: "Android", displayName: "Flutter — Android", distributionNotes: "Play internal testing track" });
H.createTarget(ctx, flutter.id, { platform: "iOS", displayName: "Flutter — iOS", distributionNotes: "TestFlight" });
H.createTarget(ctx, flutter.id, { platform: "Windows", displayName: "Flutter — Windows", distributionNotes: "MSIX installer, internal share" });
H.createTarget(ctx, tizen.id, { platform: "Samsung TV", displayName: "Tizen — Samsung TV", distributionNotes: "Tizen Studio .wgt sideload" });
H.createTarget(ctx, webos.id, { platform: "LG TV", displayName: "webOS — LG TV", distributionNotes: "webOS SDK .ipk sideload" });

// Shared tasks (all three apps)
const shared: [string, string[], string, string][] = [
  ["Sign in with email and password", ["auth", "smoke"], "high", "smoke"],
  ["Live stream playback", ["playback", "smoke"], "critical", "smoke"],
  ["Program guide shows what's on now", ["guide"], "high", "manual"],
  ["Search shows by name", ["search"], "medium", "manual"],
  ["Add and remove favorites", ["favorites"], "medium", "manual"],
  ["Replay of recent shows", ["replay", "playback"], "high", "manual"],
  ["Pause and resume live stream", ["playback"], "high", "regression"],
  ["Settings persist after restart", ["settings"], "medium", "regression"],
  ["Sign out clears the session", ["auth"], "high", "manual"],
  ["Browse the channel list", ["navigation"], "medium", "manual"],
  ["Subtitles display on live stream", ["playback", "accessibility"], "medium", "manual"],
  ["Program guide loads 24 hours ahead", ["guide"], "medium", "manual"],
  ["Player recovers after network drop", ["playback", "network"], "high", "regression"],
  ["Empty state when there are no channels", ["ui"], "low", "exploratory"],
];
for (const [title, tags, priority, type] of shared) mkTask(np.slug, [flutter.slug, tizen.slug, webos.slug], title, { tags, priority, type, source: title.includes("Pause") ? "opencode" : undefined });

// TV-only shared (D-pad)
const tvApps = [tizen.slug, webos.slug];
for (const [title, tags, priority] of [
  ["D-pad focus visible on channel list", ["tv", "focus"], "high"],
  ["D-pad focus wraps at list edges", ["tv", "focus"], "medium"],
  ["Back key returns to previous screen", ["tv", "navigation"], "high"],
  ["Focus returns to player after pause menu", ["tv", "focus"], "medium"],
  ["Banner shows focused channel name", ["tv", "ui"], "low"],
  ["OK key selects focused channel", ["tv", "navigation"], "high"],
] as const) mkTask(np.slug, tvApps, title, { tags: [...tags], priority, type: "ui" });

// Flutter-specific, PiP restricted to Android+iOS
mkTask(np.slug, [flutter.slug], "Picture-in-Picture playback on Android and iOS", {
  targets: [targetId(flutter.slug, "Android", np.slug), targetId(flutter.slug, "iOS", np.slug)],
  tags: ["pip", "playback"], priority: "high", type: "manual", source: "claude-code",
  steps: ["Start live playback", "Press Home / swipe away", "Verify PiP window appears", "Tap PiP to return"], expected: "PiP window plays without interruption.",
});
mkTask(np.slug, [flutter.slug], "Window resize keeps player aspect ratio", {
  targets: [targetId(flutter.slug, "Windows", np.slug)], tags: ["windows", "ui"], priority: "medium", type: "ui",
});
const flutterExtra: [string, string[], string, string][] = [
  ["Deep link opens channel directly", ["navigation"], "medium", "manual"],
  ["Background playback continues", ["playback"], "high", "regression"],
  ["Haptic feedback on selection", ["ui"], "low", "exploratory"],
  ["Share channel link", ["sharing"], "low", "manual"],
  ["Dark theme follows system setting", ["ui", "theme"], "medium", "ui"],
  ["App resumes after OS kill", ["lifecycle"], "high", "regression"],
  ["Large screen layout on tablets", ["ui", "layout"], "medium", "ui"],
  ["Update prompt shows new version", ["update"], "medium", "manual"],
  ["On-demand playback with seek", ["vod", "playback"], "high", "manual"],
  ["Show details dialog", ["vod"], "low", "manual"],
  ["Switch between profiles", ["auth", "profiles"], "high", "manual"],
  ["Keyboard shortcuts in player", ["keyboard"], "medium", "manual"],
];
for (const [title, tags, priority, type] of flutterExtra) mkTask(np.slug, [flutter.slug], title, { tags, priority, type, source: title.includes("On-demand") ? "opencode" : undefined });

for (const [title, tags] of [["Tizen: restart app after standby", ["tv", "lifecycle"]], ["Tizen: remote volume keys", ["tv", "remote"]], ["Tizen: memory use during long playback", ["performance"]], ["Tizen: app icon on home screen", ["ui"]]] as const)
  mkTask(np.slug, [tizen.slug], title, { tags: [...tags], priority: "medium", type: (tags as unknown as string[]).includes("performance") ? "performance" : "manual" });
for (const [title, tags] of [["webOS: Magic Remote pointer navigation", ["tv", "remote"]], ["webOS: app resumes after TV sleep", ["tv", "lifecycle"]], ["webOS: TV settings deep link", ["tv"]], ["webOS: first-launch onboarding", ["onboarding"]]] as const)
  mkTask(np.slug, [webos.slug], title, { tags: [...tags], priority: "medium", type: "manual", source: "claude-code" });

// Builds + runs. Android 45 (pass pause/resume), 46 (fail = regression). iOS 88/89 similar.
const and45 = B.createBuild(ctx, { target: targetId(flutter.slug, "Android", np.slug), version: "2.3.0", buildNumber: "45", channel: "beta", startRun: "all" });
fillRun(and45.run!.id, (title) => title.includes("Pause and resume") ? "passed" : title.includes("Subtitles") ? "failed" : (Math.random() > 0.15 ? "passed" : "todo"));
const and46 = B.createBuild(ctx, { target: targetId(flutter.slug, "Android", np.slug), version: "2.3.0", buildNumber: "46", channel: "internal", startRun: "all" });
fillRun(and46.run!.id, (title) => title.includes("Pause and resume") ? "failed" : title.includes("Settings persist") ? "failed" : "passed");
const ios88 = B.createBuild(ctx, { target: targetId(flutter.slug, "iOS", np.slug), version: "2.3.0", buildNumber: "88", channel: "beta", startRun: "all" });
fillRun(ios88.run!.id, () => "passed");
const ios89 = B.createBuild(ctx, { target: targetId(flutter.slug, "iOS", np.slug), version: "2.3.0", buildNumber: "89", channel: "internal", startRun: "all" });
fillRun(ios89.run!.id, (title) => title.includes("Picture-in-Picture") ? "failed" : "passed");
B.completeRun(ctx, ios88.run!.id);
const win = B.createBuild(ctx, { target: targetId(flutter.slug, "Windows", np.slug), version: "2.3.0", buildNumber: "12", channel: "internal", startRun: "all" });
fillRun(win.run!.id, () => "passed");
const tvBuild = B.createBuild(ctx, { target: targetId(tizen.slug, "Samsung TV", np.slug), version: "2.3.0", buildNumber: "9", channel: "beta", startRun: "all" });
fillRun(tvBuild.run!.id, (title) => title.includes("D-pad focus visible") ? "passed" : "todo");
const lgBuild = B.createBuild(ctx, { target: targetId(webos.slug, "LG TV", np.slug), version: "2.3.0", buildNumber: "9", channel: "beta", startRun: "all" });
fillRun(lgBuild.run!.id, () => "passed");

// ---------- Pocket Recipes (web + mobile; also has a "flutter" app slug) ----------
const pr = H.createProject(ctx, { name: "Pocket Recipes", slug: "pocket-recipes", description: "Demo: a recipe and meal-planning app for web and phones.", color: "#10b981", icon: "🍳" });
const prWeb = H.createApp(ctx, pr.slug, { name: "Web", slug: "web", tech: "React", color: "#34d399" });
const prFlutter = H.createApp(ctx, pr.slug, { name: "Flutter", slug: "flutter", tech: "Flutter", color: "#38bdf8" });
H.createVersion(ctx, prWeb.id, { name: "1.4.0", status: "testing" });
H.createTarget(ctx, prWeb.id, { platform: "Web", displayName: "Pocket Recipes — Web" });
H.createTarget(ctx, prFlutter.id, { platform: "Android", displayName: "Pocket Recipes — Android" });
H.createTarget(ctx, prFlutter.id, { platform: "iOS", displayName: "Pocket Recipes — iOS" });
for (const [title, tags, priority, apps] of [
  ["Import a recipe from a web link", ["import"], "high", [prWeb.slug]],
  ["Add a recipe photo from the camera", ["photos"], "high", [prFlutter.slug]],
  ["Search recipes by ingredient", ["search"], "medium", [prWeb.slug, prFlutter.slug]],
  ["Tag and filter recipes", ["tags"], "medium", [prWeb.slug, prFlutter.slug]],
  ["Open a recipe in cooking mode", ["cooking", "smoke"], "critical", [prWeb.slug, prFlutter.slug]],
  ["Delete a recipe removes its photos", ["destructive"], "high", [prWeb.slug]],
  ["Offline edits sync when back online", ["network"], "medium", [prFlutter.slug]],
  ["Shopping list built from the meal plan", ["planning"], "medium", [prWeb.slug, prFlutter.slug]],
  ["Shared recipe link expires correctly", ["sharing"], "medium", [prWeb.slug]],
  ["Nutrition summary page loads", ["ui"], "low", [prWeb.slug]],
  ["Import a 500-recipe cookbook file", ["import", "performance"], "high", [prWeb.slug]],
  ["Rename a recipe", ["edit"], "low", [prWeb.slug, prFlutter.slug]],
] as const) mkTask(pr.slug, [...apps], title, { tags: [...tags], priority, type: (tags as unknown as string[]).includes("smoke") ? "smoke" : "manual", source: title.includes("500-recipe") ? "opencode" : undefined });
const prBuild = B.createBuild(ctx, { target: targetId(prWeb.slug, "Web", pr.slug), version: "1.4.0", buildNumber: "5", channel: "beta", startRun: "all" });
fillRun(prBuild.run!.id, (title) => title.includes("500-recipe") ? "failed" : "passed");

// ---------- Garden Log (a small web-only project) ----------
const gl = H.createProject(ctx, { name: "Garden Log", slug: "garden-log", description: "Demo: a planting and watering tracker.", color: "#f97316", icon: "🌱" });
const glWeb = H.createApp(ctx, gl.slug, { name: "Web", slug: "web", tech: "React", color: "#fb923c" });
H.createTarget(ctx, glWeb.id, { platform: "Web", displayName: "Garden Log — Web" });
for (const [title, tags, priority] of [
  ["Add a plant with a photo", ["plants"], "high"], ["Filter plants by bed", ["search"], "medium"],
  ["Export the planting log to CSV", ["export"], "medium"], ["Watering reminder fires on time", ["reminders"], "medium"],
  ["Edit a plant's notes", ["plants"], "low"], ["Deleting a bed removes its plants", ["destructive"], "high"],
  ["Sign in with a magic link", ["auth"], "high"], ["Print a plant label", ["ui"], "low"],
] as const) mkTask(gl.slug, [glWeb.slug], title, { tags: [...tags], priority, type: "manual", source: title.includes("magic link") ? "claude-code" : undefined });
const glBuild = B.createBuild(ctx, { target: targetId(glWeb.slug, "Web", gl.slug), version: "0.9.0", buildNumber: "3", channel: "internal", startRun: "all" });
fillRun(glBuild.run!.id, () => "passed");

// Comments + activity examples
const firstTask = T.listTasksRaw(ctx, np.id)[0]!;
M.addComment(ctx, "task", firstTask.id, "Verified with a fresh test account — please also try an expired subscription.");
console.log(`Seeded ${(sqlite.prepare("SELECT COUNT(*) c FROM tasks").get() as { c: number }).c} tasks, ${(sqlite.prepare("SELECT COUNT(*) c FROM builds").get() as { c: number }).c} builds.`);
