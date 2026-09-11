-- M0 foundation migration — tables per docs/05-data-model.md §§3.2/3.6/3.10.
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS cameras (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL,
    frigate_id VARCHAR(100) NOT NULL UNIQUE,
    rtsp_url VARCHAR(500),
    source_type VARCHAR(30) NOT NULL DEFAULT 'rtsp',
    retention_days INT NOT NULL DEFAULT 90,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username VARCHAR(100) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(20) NOT NULL DEFAULT 'admin',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    action VARCHAR(100) NOT NULL,
    target_type VARCHAR(50),
    target_id UUID,
    metadata JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_log_user_time ON audit_log (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS events (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    frigate_event_id VARCHAR(100) NOT NULL,
    camera_id UUID NOT NULL REFERENCES cameras(id),
    object_type VARCHAR(50) NOT NULL,
    label VARCHAR(100),
    threat_score INT NOT NULL DEFAULT 0,
    threat_score_breakdown JSONB,
    top_score REAL NOT NULL DEFAULT 0.0,
    has_clip BOOLEAN NOT NULL DEFAULT false,
    has_snapshot BOOLEAN NOT NULL DEFAULT false,
    start_time TIMESTAMPTZ NOT NULL,
    end_time TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (id, start_time)
) PARTITION BY RANGE (start_time);

CREATE TABLE IF NOT EXISTS events_2026_09 PARTITION OF events
    FOR VALUES FROM ('2026-09-01 00:00:00+00') TO ('2026-10-01 00:00:00+00');
CREATE INDEX IF NOT EXISTS idx_events_camera_time ON events (camera_id, start_time DESC);
CREATE INDEX IF NOT EXISTS idx_events_threat_score ON events (threat_score DESC);
