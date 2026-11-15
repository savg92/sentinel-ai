-- Global policy toggles that admins can change at runtime (MFA enforcement).
-- Key/value keeps the schema small; values are strings ("true"/"false").
CREATE TABLE settings (
  key VARCHAR(100) PRIMARY KEY,
  value VARCHAR(255) NOT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
