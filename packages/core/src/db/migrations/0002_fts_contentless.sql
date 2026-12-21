-- tasks_fts must be contentless: on the bundled SQLite the FTS5 'delete'
-- special command fails for content/external-content tables, so deleting a
-- task (or any project/app with tasks) aborted with "SQL logic error".
-- Contentless tables store their own index copy and delete by old values.
DROP TRIGGER IF EXISTS tasks_fts_ai;
DROP TRIGGER IF EXISTS tasks_fts_ad;
DROP TRIGGER IF EXISTS tasks_fts_au;
DROP TABLE IF EXISTS tasks_fts;
CREATE VIRTUAL TABLE IF NOT EXISTS tasks_fts USING fts5(title, description, steps, tags, content='', tokenize='unicode61');
INSERT INTO tasks_fts(rowid, title, description, steps, tags) SELECT rowid, title, description, steps, tags FROM tasks;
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
