import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { openDb, type Ctx } from "@testdeck/core";
import { createAuthState, principalFromKey } from "./auth.js";
import { createMcpServer } from "./mcp.js";

// stdio MCP: TESTDECK_DB (default DATABASE_PATH) + TESTDECK_API_KEY (required).
// TESTDECK_URL is accepted for parity with HTTP clients; when set and no DB file
// exists, the local DB path is still used (agents run against the same host).
const dbPath = process.env.TESTDECK_DB ?? process.env.DATABASE_PATH ?? ".data/testdeck.db";
const key = process.env.TESTDECK_API_KEY;
if (!key) { console.error("TESTDECK_API_KEY is required for stdio MCP"); process.exit(1); }
const { sqlite, db } = openDb(dbPath);
const auth = await createAuthState(db, sqlite);
const principal = principalFromKey(auth, key);
if (!principal) { console.error("Invalid or revoked TESTDECK_API_KEY"); process.exit(1); }
const ctx: Ctx = { db, sqlite, actor: principal.actor };
const server = createMcpServer(ctx, { keyScopeApps: principal.keyRow?.scopeType === "apps" ? principal.keyRow.scopeIds : undefined, keyRow: principal.keyRow });
await server.connect(new StdioServerTransport());
console.error(`TestDeck stdio MCP ready as ${principal.actor.name}`);
