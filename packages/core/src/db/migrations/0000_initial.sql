CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, description TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT '#6366f1', icon TEXT NOT NULL DEFAULT '📁', archived INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT (unixepoch('ms')), updated_at INTEGER NOT NULL DEFAULT (unixepoch('ms')));
CREATE TABLE IF NOT EXISTS apps (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL, slug TEXT NOT NULL, tech TEXT NOT NULL DEFAULT '', repo_url TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT '#0ea5e9', archived INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT (unixepoch('ms')), updated_at INTEGER NOT NULL DEFAULT (unixepoch('ms')), UNIQUE(project_id, slug));
CREATE INDEX IF NOT EXISTS apps_project_idx ON apps(project_id);
CREATE TABLE IF NOT EXISTS app_versions (id TEXT PRIMARY KEY, app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','testing','released')), target_date INTEGER, notes TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL DEFAULT (unixepoch('ms')), updated_at INTEGER NOT NULL DEFAULT (unixepoch('ms')), UNIQUE(app_id, name));
CREATE INDEX IF NOT EXISTS app_versions_app_idx ON app_versions(app_id);
CREATE TABLE IF NOT EXISTS targets (id TEXT PRIMARY KEY, app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE, platform TEXT NOT NULL CHECK (platform IN ('Android','iOS','Windows','macOS','Linux','Web','Samsung TV','LG TV','Android TV','Other')), display_name TEXT NOT NULL, distribution_notes TEXT NOT NULL DEFAULT '', archived INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT (unixepoch('ms')), updated_at INTEGER NOT NULL DEFAULT (unixepoch('ms')), UNIQUE(app_id, platform));
CREATE INDEX IF NOT EXISTS targets_app_idx ON targets(app_id);
CREATE TABLE IF NOT EXISTS builds (id TEXT PRIMARY KEY, target_id TEXT NOT NULL REFERENCES targets(id) ON DELETE CASCADE, version TEXT NOT NULL, build_number TEXT NOT NULL, channel TEXT NOT NULL DEFAULT 'internal' CHECK (channel IN ('dev','beta','internal','production')), app_version_id TEXT REFERENCES app_versions(id) ON DELETE SET NULL, notes TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL DEFAULT 'user', created_at INTEGER NOT NULL DEFAULT (unixepoch('ms')));
CREATE INDEX IF NOT EXISTS builds_target_idx ON builds(target_id, created_at DESC);
CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', steps TEXT NOT NULL DEFAULT '[]', expected TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]', priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high','critical')), type TEXT NOT NULL DEFAULT 'manual' CHECK (type IN ('manual','regression','smoke','exploratory','ui','performance')), source TEXT NOT NULL DEFAULT 'user', refs TEXT NOT NULL DEFAULT '[]', archived INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT (unixepoch('ms')), updated_at INTEGER NOT NULL DEFAULT (unixepoch('ms')));
CREATE INDEX IF NOT EXISTS tasks_project_idx ON tasks(project_id, archived);
CREATE TABLE IF NOT EXISTS task_apps (task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE, PRIMARY KEY(task_id, app_id));
CREATE INDEX IF NOT EXISTS task_apps_app_idx ON task_apps(app_id);
CREATE TABLE IF NOT EXISTS task_targets (task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, target_id TEXT NOT NULL REFERENCES targets(id) ON DELETE CASCADE, PRIMARY KEY(task_id, target_id));
CREATE INDEX IF NOT EXISTS task_targets_target_idx ON task_targets(target_id);
CREATE TABLE IF NOT EXISTS test_runs (id TEXT PRIMARY KEY, build_id TEXT NOT NULL REFERENCES builds(id) ON DELETE CASCADE, filter_type TEXT NOT NULL DEFAULT 'all' CHECK (filter_type IN ('all','smoke','regression')), filter_tag TEXT, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','completed')), created_by TEXT NOT NULL DEFAULT 'user', created_at INTEGER NOT NULL DEFAULT (unixepoch('ms')), completed_at INTEGER);
CREATE INDEX IF NOT EXISTS test_runs_build_idx ON test_runs(build_id, created_at DESC);
CREATE TABLE IF NOT EXISTS results (id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','in_progress','passed','failed','blocked','skipped')), note TEXT NOT NULL DEFAULT '', tester TEXT NOT NULL DEFAULT 'user', updated_at INTEGER NOT NULL DEFAULT (unixepoch('ms')), UNIQUE(run_id, task_id));
CREATE INDEX IF NOT EXISTS results_task_idx ON results(task_id);
CREATE TABLE IF NOT EXISTS comments (id TEXT PRIMARY KEY, entity_type TEXT NOT NULL CHECK (entity_type IN ('task','result','run','build')), entity_id TEXT NOT NULL, author TEXT NOT NULL DEFAULT 'user', body TEXT NOT NULL, created_at INTEGER NOT NULL DEFAULT (unixepoch('ms')));
CREATE INDEX IF NOT EXISTS comments_entity_idx ON comments(entity_type, entity_id, created_at);
CREATE TABLE IF NOT EXISTS activity_log (id TEXT PRIMARY KEY, actor TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, action TEXT NOT NULL, details TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL DEFAULT (unixepoch('ms')));
CREATE INDEX IF NOT EXISTS activity_entity_idx ON activity_log(entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS activity_actor_idx ON activity_log(actor, created_at DESC);
CREATE TABLE IF NOT EXISTS api_keys (id TEXT PRIMARY KEY, name TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE, prefix TEXT NOT NULL, scope_type TEXT NOT NULL DEFAULT 'all' CHECK (scope_type IN ('all','projects','apps')), scope_ids TEXT NOT NULL DEFAULT '[]', permission TEXT NOT NULL DEFAULT 'read' CHECK (permission IN ('read','write')), revoked INTEGER NOT NULL DEFAULT 0, last_used_at INTEGER, created_at INTEGER NOT NULL DEFAULT (unixepoch('ms')));
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, username TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL DEFAULT (unixepoch('ms')));
CREATE INDEX IF NOT EXISTS sessions_token_idx ON sessions(token_hash);
CREATE VIRTUAL TABLE IF NOT EXISTS tasks_fts USING fts5(title, description, steps, tags, content='', tokenize='unicode61');
CREATE TRIGGER IF NOT EXISTS tasks_fts_ai AFTER INSERT ON tasks BEGIN
  INSERT INTO tasks_fts(rowid, title, description, steps, tags) VALUES (NEW.rowid, NEW.title, NEW.description, NEW.steps, NEW.tags);
END;
CREATE TRIGGER IF NOT EXISTS tasks_fts_ad AFTER DELETE ON tasks BEGIN
  INSERT INTO tasks_fts(tasks_fts, rowid, title, description, steps, tags) VALUES ('delete', OLD.rowid, OLD.title, OLD.description, OLD.steps, OLD.tags);
END;
CREATE TRIGGER IF NOT EXISTS tasks_fts_au AFTER UPDATE ON tasks BEGIN
  INSERT INTO tasks_fts(tasks_fts, rowid, title, description, steps, tags) VALUES ('delete', OLD.rowid, OLD.title, OLD.description, OLD.steps, OLD.tags);
  INSERT INTO tasks_fts(rowid, title, description, steps, tags) VALUES (NEW.rowid, NEW.title, NEW.description, NEW.steps, NEW.tags);
END;
