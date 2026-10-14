-- Refresh rotation race tolerance (07-security.md §2.2): chain-following for
-- reuse within the grace window. revoked + replaced_by lets a concurrent
-- retry follow the chain forward instead of tripping theft response.
ALTER TABLE refresh_sessions ADD COLUMN IF NOT EXISTS replaced_by UUID REFERENCES refresh_sessions(id) ON DELETE SET NULL;
