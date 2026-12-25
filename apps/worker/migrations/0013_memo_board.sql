-- Additive only. Old rows keep their content; the web shows their first line as the title.
-- links_json holds the ids of linked memos. deleted_at marks a thrown away memo, so it can come back.
ALTER TABLE memos ADD COLUMN title TEXT;
ALTER TABLE memos ADD COLUMN board_x INTEGER;
ALTER TABLE memos ADD COLUMN board_y INTEGER;
ALTER TABLE memos ADD COLUMN color INTEGER;
ALTER TABLE memos ADD COLUMN links_json TEXT;
ALTER TABLE memos ADD COLUMN deleted_at TEXT;
