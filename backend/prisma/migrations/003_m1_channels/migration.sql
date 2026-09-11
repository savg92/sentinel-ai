-- M1: notification channel configs (06-api-spec.md §1.7) + camera capture
-- characteristics for FR-STORE-01 storage estimates. Idempotent.

CREATE TABLE IF NOT EXISTS notification_channels (
    channel VARCHAR(30) PRIMARY KEY,
    enabled BOOLEAN NOT NULL DEFAULT false,
    config JSONB NOT NULL DEFAULT '{}',
    threshold INT NOT NULL DEFAULT 70,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE cameras ADD COLUMN IF NOT EXISTS width INT;
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS height INT;
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS fps INT;
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS bitrate_kbps INT;
