-- Audit trail immutability (07-security.md §5): the hash chain covers user_id,
-- so ON DELETE SET NULL rewrote recorded history whenever a deleted user had
-- authenticated (chain break at their first login row). The trail keeps the
-- author's UUID with no foreign key — deleting a user never mutates rows.
ALTER TABLE audit_log DROP CONSTRAINT IF EXISTS audit_log_user_id_fkey;
