-- Least-privilege runtime role so RLS policies (004_multitenancy) actually bite.
-- The app otherwise connects as the migration owner, which bypasses RLS by design.
--
-- Run once as the migration superuser:
--   export APP_PW=$(cat secrets/db_app_password.txt)
--   psql "$DATABASE_URL" -c "SET app.password = '$APP_PW'" -f backend/prisma/restricted-role.sql
-- Then set DATABASE_URL_APP (generate-secrets.sh writes
-- secrets/database_url_app.txt) and restart the backend. DbModule prefers
-- DATABASE_URL_APP when present (05-data-model.md §6).

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'sentinel_api') THEN
    EXECUTE format('CREATE ROLE sentinel_api LOGIN PASSWORD %L', current_setting('app.password'));
  END IF;
END
$$;

GRANT CONNECT ON DATABASE sentinel_ai TO sentinel_api;
GRANT USAGE ON SCHEMA public TO sentinel_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO sentinel_api;
ALTER DEFAULT PRIVILEGES FOR ROLE sentinel IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO sentinel_api;
