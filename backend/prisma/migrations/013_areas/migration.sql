-- Property areas: user-facing groupings of cameras inside a site
-- (e.g. "Front yard", "Garage"); a camera sits in at most one area.
-- Separate from detection zones (per-camera polygons feeding rules and
-- analytics). No RLS, like zones/sites/memberships: services enforce site
-- scope, and default privileges already grant the runtime role access.
CREATE TABLE areas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id UUID NULL,
  name VARCHAR(100) NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
ALTER TABLE cameras ADD COLUMN area_id UUID NULL REFERENCES areas(id) ON DELETE SET NULL;
