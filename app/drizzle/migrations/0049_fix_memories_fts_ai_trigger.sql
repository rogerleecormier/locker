-- Migration: fix memories_ai FTS5 external-content trigger
--
-- Migration 0045 added `DELETE FROM memories_fts WHERE rowid = new.rowid;`
-- inside `memories_ai`, which is invalid on FTS5 external-content virtual tables
-- (`content='memories'`) and raises SQLITE_CORRUPT_VTAB on every INSERT into `memories`.
-- Restore the standard FTS5 external-content insert trigger.

DROP TRIGGER IF EXISTS memories_ai;
--> statement-breakpoint
CREATE TRIGGER memories_ai AFTER INSERT ON memories BEGIN
  INSERT INTO memories_fts(rowid, category, tags) VALUES (new.rowid, new.category, new.tags);
END;
