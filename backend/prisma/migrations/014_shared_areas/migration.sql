-- Shared area membership: a camera can belong to several areas (e.g. a
-- driveway camera in both "Front yard" and "Entrance"). Replaces the
-- single cameras.area_id column (013) with a join table; existing
-- assignments migrate over, then the column goes away so there is exactly
-- one source of truth. No RLS (like areas): services enforce site scope.
CREATE TABLE camera_areas (
  area_id UUID NOT NULL REFERENCES areas(id) ON DELETE CASCADE,
  camera_id UUID NOT NULL REFERENCES cameras(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  PRIMARY KEY (area_id, camera_id)
);
INSERT INTO camera_areas (area_id, camera_id)
  SELECT area_id, id FROM cameras WHERE area_id IS NOT NULL
  ON CONFLICT DO NOTHING;
ALTER TABLE cameras DROP COLUMN area_id;
