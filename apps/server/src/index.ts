import { serve } from "@hono/node-server";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestDeckApp } from "./app.js";

/** Default DB lives at the repo root, regardless of which directory npm runs us from. */
function defaultDbPath(): string {
  if (process.env.DATABASE_PATH) return process.env.DATABASE_PATH;
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, "apps")) && existsSync(join(dir, "packages"))) return join(dir, ".data", "testdeck.db");
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return ".data/testdeck.db";
}
process.env.DATABASE_PATH = defaultDbPath();

const port = Number(process.env.PORT ?? 3000);
let app;
try {
  app = createTestDeckApp();
} catch (err) {
  console.error(`[server] Failed to start TestDeck on port ${port}:`, err);
  console.error("[server] Check DATABASE_PATH and that no other process is using the DB/port. Exiting.");
  process.exit(1);
}
const server = serve({ fetch: app.fetch, port }, (info) => {
  console.log(`TestDeck listening on http://localhost:${info.port} (API /api/v1, MCP /mcp, docs /docs)`);
});
server.on("error", (err: any) => {
  if (err?.code === "EADDRINUSE") {
    console.error(`[server] Port ${port} is already in use — is another TestDeck server already running?`);
    console.error(`[server] Stop the other instance, or start with a different PORT (e.g. PORT=3001 npm run dev). Exiting.`);
  } else {
    console.error("[server] Failed to bind:", err);
  }
  process.exit(1);
});
