-- M4 tamper-evident audit (07-security.md §5): hash chain columns.
-- Backfill leaves existing rows unchained (NULL); the chain starts at the
-- first row written after this migration.
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS prev_hash VARCHAR(64);
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS entry_hash VARCHAR(64);
