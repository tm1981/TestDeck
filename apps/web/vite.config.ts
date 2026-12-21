import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import type { ServerResponse } from "node:http";

// API server the dev UI talks to (override with TESTDECK_API_URL).
const target = process.env.TESTDECK_API_URL ?? "http://localhost:3000";

const apiProxy = {
  target,
  changeOrigin: true,
  // Error handlers must be attached here: vite's proxy ignores an `onError` option.
  configure(proxy: { on(event: "error", listener: (err: Error, req: unknown, res: unknown) => void): void }) {
    proxy.on("error", (_err, _req, res) => {
      console.error(`\n[web] API proxy error — the TestDeck server (${target}) is not running.`);
      console.error("[web] Start it with `npm run dev` (server + web) or `npm run dev:server`, then retry.\n");
      const out = res as Partial<ServerResponse>;
      if (out.writeHead && out.end && !out.headersSent) {
        out.writeHead(502, { "content-type": "application/json" });
        out.end(JSON.stringify({ error: { code: "SERVER_UNAVAILABLE", message: `TestDeck API server is not running at ${target}. Start it with \`npm run dev\`.` } }));
      }
    });
  },
};

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": apiProxy,
      "/mcp": apiProxy,
      "/docs": apiProxy,
      "/health": apiProxy,
    },
  },
});
