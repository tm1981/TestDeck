-- What a result was before its last status change, so a mis-tap can be undone exactly.
CREATE TABLE result_undo (
  result_id TEXT PRIMARY KEY REFERENCES results(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  note TEXT NOT NULL,
  tester TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  explicit_todo INTEGER NOT NULL DEFAULT 0
);
