import { mkdirSync, readdirSync, copyFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "src", "db", "migrations");
const dest = join(here, "dist", "db", "migrations");
mkdirSync(dest, { recursive: true });
for (const f of readdirSync(src).filter((f) => f.endsWith(".sql"))) {
  copyFileSync(join(src, f), join(dest, f));
}
console.log(`copied ${readdirSync(src).filter((f) => f.endsWith(".sql")).length} migrations to dist/db/migrations`);
