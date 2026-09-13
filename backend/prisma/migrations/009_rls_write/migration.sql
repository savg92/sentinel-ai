-- RLS writes: the 004 policies only carried USING, which rejects every
-- INSERT/UPDATE under the restricted role. Recreate with WITH CHECK so
-- rows can be written exactly when they satisfy the same site predicate.
-- The app binds app.site_id transaction-locally per request/work unit
-- (TenantService.transact); without it every write fails closed.
DROP POLICY IF EXISTS tenant_isolation ON cameras;
DROP POLICY IF EXISTS tenant_isolation ON rules;
DROP POLICY IF EXISTS tenant_isolation ON audit_log;
DROP POLICY IF EXISTS tenant_isolation ON face_profiles;

CREATE POLICY tenant_isolation ON cameras
    USING (site_id = NULLIF(current_setting('app.site_id', true), '')::uuid)
    WITH CHECK (site_id = NULLIF(current_setting('app.site_id', true), '')::uuid);
CREATE POLICY tenant_isolation ON rules
    USING (site_id = NULLIF(current_setting('app.site_id', true), '')::uuid)
    WITH CHECK (site_id = NULLIF(current_setting('app.site_id', true), '')::uuid);
CREATE POLICY tenant_isolation ON audit_log
    USING (site_id IS NULL OR site_id = NULLIF(current_setting('app.site_id', true), '')::uuid)
    WITH CHECK (site_id IS NULL OR site_id = NULLIF(current_setting('app.site_id', true), '')::uuid);
CREATE POLICY tenant_isolation ON face_profiles
    USING (site_id = NULLIF(current_setting('app.site_id', true), '')::uuid)
    WITH CHECK (site_id = NULLIF(current_setting('app.site_id', true), '')::uuid);
