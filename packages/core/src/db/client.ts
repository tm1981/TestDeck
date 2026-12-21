import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { readFileSync, readdirSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "./schema.js";

export type DB = ReturnType<typeof drizzle<typeof schema>>;
export type SqliteDb = Database.Database;

export function newId(prefix = ""): string {
  // Text id: timestamp + random hex (ULID-like, sortable-ish, no extra dep)
  const t = Date.now().toString(36);
  const r = Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 8);
  return prefix ? `${prefix}_${t}${r}` : `${t}${r}`;
}

export function migrationsDir(): string {
  // dist/db/migrations when built, src/db/migrations when via tsx/vitest
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [join(here, "migrations"), join(here, "..", "..", "src", "db", "migrations")];
  for (const c of candidates) if (existsSync(c)) return c;
  return candidates[0]!;
}

export function runMigrations(sqlite: SqliteDb): string[] {
  sqlite.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA synchronous=NORMAL;");
  const dir = migrationsDir();
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".sql")).sort() : [];
  sqlite.exec("CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL);");
  const applied = new Set((sqlite.prepare("SELECT name FROM _migrations").all() as { name: string }[]).map((r) => r.name));
  const done: string[] = [];
  for (const f of files) {
    if (applied.has(f)) continue;
    const sqlText = readFileSync(join(dir, f), "utf8");
    sqlite.transaction(() => {
      sqlite.exec(sqlText);
      sqlite.prepare("INSERT INTO _migrations(name, applied_at) VALUES (?, ?)").run(f, Date.now());
    })();
    done.push(f);
  }
  return done;
}

export function openDb(path: string): { sqlite: SqliteDb; db: DB } {
  if (path !== ":memory:") {
    const dir = dirname(path);
    if (dir && dir !== ".") mkdirSync(dir, { recursive: true });
  }
  const sqlite = new Database(path);
  sqlite.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA synchronous=NORMAL;");
  runMigrations(sqlite);
  return { sqlite, db: drizzle(sqlite, { schema }) };
}

export function openMemoryDb(): { sqlite: SqliteDb; db: DB } {
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA synchronous=NORMAL;");
  runMigrations(sqlite);
  return { sqlite, db: drizzle(sqlite, { schema }) };
}
