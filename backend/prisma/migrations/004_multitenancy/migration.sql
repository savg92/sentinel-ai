-- M4 multitenancy: shared schema + site_id + RLS (ADR-009, 05-data-model.md §6).
-- Primary enforcement lives in API guards; RLS below is the backstop for
-- direct DB access (binds once the app connects under a non-owner role;
-- the compose owner bypasses RLS by design, so guards are authoritative today).

CREATE TABLE IF NOT EXISTS sites (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org VARCHAR(100) NOT NULL DEFAULT 'default',
    name VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS memberships (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    rbac_role VARCHAR(20) NOT NULL,
    PRIMARY KEY (user_id, site_id)
);

CREATE TABLE IF NOT EXISTS permissions (
    role VARCHAR(20) NOT NULL,
    capability VARCHAR(100) NOT NULL,
    PRIMARY KEY (role, capability)
);

-- Capability seed mirrors 07-security.md §2.4 (Owner/Site-Admin/Operator/Viewer).
INSERT INTO permissions (role, capability) VALUES
    ('Owner', 'users.manage'), ('Owner', 'cameras.manage'), ('Owner', 'cameras.read'),
    ('Owner', 'zones.manage'), ('Owner', 'rules.manage'), ('Owner', 'channels.manage'),
    ('Owner', 'faces.manage'), ('Owner', 'audit.read'), ('Owner', 'secrets.manage'),
    ('Site-Admin', 'cameras.manage'), ('Site-Admin', 'cameras.read'),
    ('Site-Admin', 'zones.manage'), ('Site-Admin', 'rules.manage'), ('Site-Admin', 'channels.manage'),
    ('Site-Admin', 'faces.manage'), ('Site-Admin', 'audit.read'),
    ('Operator', 'cameras.read'), ('Operator', 'events.read'), ('Operator', 'audit.read'),
    ('Viewer', 'cameras.read'), ('Viewer', 'events.read'), ('Viewer', 'audit.read')
ON CONFLICT DO NOTHING;

ALTER TABLE cameras ADD COLUMN IF NOT EXISTS site_id UUID REFERENCES sites(id);
ALTER TABLE rules ADD COLUMN IF NOT EXISTS site_id UUID REFERENCES sites(id);
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS site_id UUID REFERENCES sites(id);
ALTER TABLE face_profiles ADD COLUMN IF NOT EXISTS site_id UUID REFERENCES sites(id);

-- Default-site backfill: pre-multitenancy rows belong to the default site.
INSERT INTO sites (id, org, name)
    VALUES ('00000000-0000-0000-0000-000000000001', 'default', 'Default site')
ON CONFLICT (id) DO NOTHING;

UPDATE cameras SET site_id = '00000000-0000-0000-0000-000000000001' WHERE site_id IS NULL;
UPDATE rules SET site_id = '00000000-0000-0000-0000-000000000001' WHERE site_id IS NULL;
UPDATE audit_log SET site_id = '00000000-0000-0000-0000-000000000001' WHERE site_id IS NULL;
UPDATE face_profiles SET site_id = '00000000-0000-0000-0000-000000000001' WHERE site_id IS NULL;

-- RLS backstop: rows are visible only within the request's app.site_id scope.
ALTER TABLE cameras ENABLE ROW LEVEL SECURITY;
ALTER TABLE rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE face_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON cameras;
CREATE POLICY tenant_isolation ON cameras
    USING (site_id = NULLIF(current_setting('app.site_id', true), '')::uuid);
DROP POLICY IF EXISTS tenant_isolation ON rules;
CREATE POLICY tenant_isolation ON rules
    USING (site_id = NULLIF(current_setting('app.site_id', true), '')::uuid);
DROP POLICY IF EXISTS tenant_isolation ON audit_log;
CREATE POLICY tenant_isolation ON audit_log
    USING (site_id = NULLIF(current_setting('app.site_id', true), '')::uuid);
DROP POLICY IF EXISTS tenant_isolation ON face_profiles;
CREATE POLICY tenant_isolation ON face_profiles
    USING (site_id = NULLIF(current_setting('app.site_id', true), '')::uuid);
