# 05 - Data Model & Database Specification

## 1. Relational & Vector Schema Overview

Sentinel AI utilizes PostgreSQL 18+ as its primary persistent store. The schema integrates standard relational models with the `pgvector` extension for facial embedding searches and monthly range partitioning for high-volume detection event logs.

Only **durable** events (per `02-srs.md` FR-EIS-02) are persisted here: person/object detections, rule matches, notifications sent, face recognitions, and recording bookmarks. Ephemeral events (camera heartbeats, CPU/memory stats) are handled in-memory by the Health & Observability service and are intentionally absent from this schema.

---

## 2. Core ER Diagram

```mermaid
erDiagram
    cameras ||--o{ zones : has
    cameras ||--o{ rules : "optionally scoped to"
    zones ||--o{ rules : "optionally scoped to"
    cameras ||--o{ events : records
    events ||--o{ behavior_logs : produces
    events ||--o{ rule_matches : produces
    rules ||--o{ rule_matches : matched_by
    events ||--o{ face_recognitions : produces
    events ||--o{ notifications : triggers
    events ||--o{ recording_bookmarks : references
    face_profiles ||--o{ face_embeddings : enrolled_with
    face_profiles ||--o{ face_recognitions : "matched to (nullable)"
    users ||--o{ audit_log : performs

    cameras {
        uuid id PK
        string name
        string frigate_id
        string rtsp_url
        string source_type
        int retention_days
    }
    zones {
        uuid id PK
        uuid camera_id FK
        string name
        jsonb polygon_coords
        real threat_multiplier
    }
    rules {
        uuid id PK
        string name
        uuid camera_id FK
        uuid zone_id FK
        string object_type
        time time_start
        time time_end
        int min_threat_score
        boolean enabled
    }
    events {
        uuid id PK
        string frigate_event_id
        uuid camera_id FK
        string object_type
        int threat_score
        jsonb threat_score_breakdown
        timestamptz start_time
        timestamptz end_time
    }
    behavior_logs {
        uuid id PK
        uuid event_id FK
        string behavior_type
        int dwell_seconds
        int crossing_count
    }
    rule_matches {
        uuid id PK
        uuid event_id FK
        uuid rule_id FK
        timestamptz matched_at
    }
    face_profiles {
        uuid id PK
        string name
        string role
        string identity_tier
        timestamptz first_seen
        timestamptz last_seen
        int visit_count
    }
    face_embeddings {
        uuid id PK
        uuid profile_id FK
        vector embedding
        string snapshot_path
    }
    face_recognitions {
        uuid id PK
        uuid event_id FK
        uuid profile_id FK
        real similarity
        string snapshot_path
    }
    notifications {
        uuid id PK
        uuid event_id FK
        uuid camera_id FK
        string channel
        string status
        timestamptz sent_at
    }
    recording_bookmarks {
        uuid id PK
        uuid camera_id FK
        uuid event_id FK
        string frigate_recording_id
        string note
    }
    users {
        uuid id PK
        string username
        string password_hash
        string role
    }
    audit_log {
        uuid id PK
        uuid user_id FK
        string action
        string target_type
        jsonb metadata
    }
```

---

## 3. SQL Table Definitions & Indexing

### 3.1 `pgvector` Extension Setup
```sql
CREATE EXTENSION IF NOT EXISTS vector;
```

### 3.2 `cameras` & `zones`
```sql
CREATE TABLE cameras (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL,
    frigate_id VARCHAR(100) NOT NULL UNIQUE,
    rtsp_url VARCHAR(500),
    source_type VARCHAR(30) NOT NULL DEFAULT 'rtsp', -- 'poe_rtsp', 'onvif', 'wifi_rtsp', 'usb', 'mobile'
    retention_days INT NOT NULL DEFAULT 90, -- per-camera override for Storage & Retention Service (FR-STORE-03)
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE zones (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    camera_id UUID NOT NULL REFERENCES cameras(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    polygon_coords JSONB NOT NULL,
    threat_multiplier REAL NOT NULL DEFAULT 1.0 -- maps to M_zone in 04-ai-design.md
);
```

### 3.2a `areas` & `camera_areas` (property-level camera groupings)
```sql
-- Migration 013 created areas + cameras.area_id; migration 014 replaced the
-- single-assignment column with this join table (shared membership: one
-- camera can belong to several areas) after existing assignments were copied.
CREATE TABLE areas (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_id UUID,                      -- NULL = shared across sites (see §6 plan)
    name VARCHAR(100) NOT NULL,
    sort_order INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE camera_areas (
    area_id UUID NOT NULL REFERENCES areas(id) ON DELETE CASCADE,
    camera_id UUID NOT NULL REFERENCES cameras(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (area_id, camera_id)   -- membership is a set, never duplicated
);
```

Deleting an area drops only memberships (`ON DELETE CASCADE` on the join table) — cameras are never deleted by area operations. Deleting a camera drops its memberships. No RLS here (like `zones`/`sites`/`memberships`): the services enforce site scope on every read and write, and cross-site membership is a 403.

### 3.3 `rules` (Rule Engine configuration — FR-RES-01..04)
```sql
CREATE TABLE rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL,
    camera_id UUID REFERENCES cameras(id) ON DELETE CASCADE, -- NULL = applies to all cameras
    zone_id UUID REFERENCES zones(id) ON DELETE CASCADE,     -- NULL = applies to all zones on the camera
    object_type VARCHAR(50) NOT NULL,
    time_start TIME,   -- NULL = no time restriction
    time_end TIME,
    min_threat_score INT NOT NULL DEFAULT 0,
    enabled BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_rules_enabled_camera ON rules (camera_id, enabled) WHERE enabled = true;
```

### 3.4 `face_profiles` & `face_embeddings`
```sql
CREATE TABLE face_profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL,
    role VARCHAR(50) NOT NULL DEFAULT 'visitor', -- 'family', 'friend', 'service', 'unknown'
    -- identity_tier maps `role` to the F_identity buckets used in 04-ai-design.md:
    --   family              -> 'family'   (F_identity = 0.1)
    --   friend, service     -> 'visitor'  (F_identity = 0.4)
    --   unassigned/unknown  -> 'unknown'  (F_identity = 1.0)
    identity_tier VARCHAR(20) NOT NULL DEFAULT 'unknown',
    notes TEXT,
    first_seen TIMESTAMPTZ,   -- cached from face_recognitions for fast visitor-history reads (FR-FRS-06)
    last_seen TIMESTAMPTZ,
    visit_count INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE face_embeddings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    profile_id UUID REFERENCES face_profiles(id) ON DELETE CASCADE,
    embedding vector(512) NOT NULL,
    snapshot_path VARCHAR(500),
    confidence REAL NOT NULL DEFAULT 1.0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- HNSW Vector Index for fast cosine similarity search
CREATE INDEX idx_face_embeddings_hnsw
ON face_embeddings
USING hnsw (embedding vector_cosine_ops)
WITH (m = 16, ef_construction = 64);
```

### 3.5 `face_recognitions` (per-event match results — durable "face recognized" event)
```sql
-- Distinct from face_embeddings (enrollment reference vectors): this table records
-- the outcome of matching a *live* detection snapshot against enrolled profiles.
-- profile_id IS NULL represents an unassigned snapshot awaiting user review (PRD US-05).
CREATE TABLE face_recognitions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID NOT NULL,
    profile_id UUID REFERENCES face_profiles(id) ON DELETE SET NULL,
    embedding vector(512) NOT NULL,
    similarity REAL,
    snapshot_path VARCHAR(500),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_face_recognitions_profile_time ON face_recognitions (profile_id, created_at DESC);
CREATE INDEX idx_face_recognitions_unassigned ON face_recognitions (created_at) WHERE profile_id IS NULL;
```

### 3.6 Partitioned `events` Table
```sql
CREATE TABLE events (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    frigate_event_id VARCHAR(100) NOT NULL,
    camera_id UUID NOT NULL REFERENCES cameras(id),
    object_type VARCHAR(50) NOT NULL, -- 'person', 'car', etc.
    label VARCHAR(100),
    threat_score INT NOT NULL DEFAULT 0,
    threat_score_breakdown JSONB, -- stores B_obj, M_time, M_zone, M_behavior, F_identity for auditability (04-ai-design.md §3)
    top_score REAL NOT NULL DEFAULT 0.0,
    has_clip BOOLEAN NOT NULL DEFAULT false,
    has_snapshot BOOLEAN NOT NULL DEFAULT false,
    start_time TIMESTAMPTZ NOT NULL,
    end_time TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (id, start_time)
) PARTITION BY RANGE (start_time);

-- Automated Monthly Partition Examples
CREATE TABLE events_2026_08 PARTITION OF events
    FOR VALUES FROM ('2026-08-01 00:00:00+00') TO ('2026-09-01 00:00:00+00');

CREATE INDEX idx_events_camera_time ON events (camera_id, start_time DESC);
CREATE INDEX idx_events_threat_score ON events (threat_score DESC);
```

### 3.7 `behavior_logs` and `rule_matches`
```sql
CREATE TABLE behavior_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID NOT NULL,
    behavior_type VARCHAR(30) NOT NULL, -- 'loitering', 'standing', 'repeated_crossing'
    dwell_seconds INT,
    crossing_count INT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Durable "rule matched" event (blueprint §Event Reliability)
CREATE TABLE rule_matches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID NOT NULL,
    rule_id UUID NOT NULL REFERENCES rules(id) ON DELETE CASCADE,
    matched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_rule_matches_event ON rule_matches (event_id);
```

### 3.8 `notifications` (durable "notification sent" event)
```sql
CREATE TABLE notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID NOT NULL,
    camera_id UUID NOT NULL REFERENCES cameras(id),
    channel VARCHAR(30) NOT NULL, -- 'telegram', 'email', 'push'
    status VARCHAR(20) NOT NULL DEFAULT 'sent', -- 'sent', 'failed', 'rate_limited'
    sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Supports FR-NFS-03 rate limiting: "max 1 alert per camera per 60s"
CREATE INDEX idx_notifications_camera_time ON notifications (camera_id, sent_at DESC);
```

### 3.9 `recording_bookmarks` (durable "recording bookmarked" event)
```sql
CREATE TABLE recording_bookmarks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    camera_id UUID NOT NULL REFERENCES cameras(id),
    event_id UUID, -- nullable: a bookmark may be created manually, not tied to a detection
    frigate_recording_id VARCHAR(100) NOT NULL,
    start_time TIMESTAMPTZ NOT NULL,
    end_time TIMESTAMPTZ,
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

### 3.10 `users` & `audit_log` (NFR-SEC-01, NFR-SEC-02, NFR-SEC-05)
```sql
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username VARCHAR(100) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL, -- Argon2id
    role VARCHAR(20) NOT NULL DEFAULT 'admin', -- platform role; site access is expressed by site_members RBAC (Milestone 4)
    mfa_secret VARCHAR(64), -- base32 TOTP secret; NULL until enrollment
    mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE audit_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID, -- no FK: the hash chain covers user_id, so user deletion must never mutate recorded rows (07-security.md §5)
    action VARCHAR(100) NOT NULL, -- e.g. 'login', 'rule.create', 'face_profile.enroll', 'zone.update'
    target_type VARCHAR(50),
    target_id UUID,
    metadata JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_log_user_time ON audit_log (user_id, created_at DESC);
```

### 3.11 `settings` (runtime policy toggles)

Small key/value store so admins can change system policy without editing compose env vars or restarting. Migration `015_settings`.

```sql
CREATE TABLE settings (
    key VARCHAR(100) PRIMARY KEY,
    value VARCHAR(255) NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

Current key: `mfa.enforce` (`"true"`/`"false"`). The backend reads it on each login/SSO decision; a missing row or an unreachable database falls back to the `MFA_ENFORCE` environment variable (default true). Writes are admin-only and audited (`mfa.policy.enable` / `mfa.policy.disable`).

---

## 4. Retention & Cleanup Strategy

Sentinel AI implements automated background retention jobs managed via BullMQ, run by the Storage & Retention Service (`03-architecture.md` §2.8) per FR-STORE-03. Retention is **configurable per camera** via `cameras.retention_days`, not a single global constant:

- **Durable Event Metadata**: Retained per-camera `retention_days` (default 90). Older monthly partitions are dropped via `DROP TABLE events_YYYY_MM` once no camera referencing that partition still requires the data — or, more simply, once the oldest configured `retention_days` across all cameras has elapsed for that partition's range.
- **Face Embeddings** (enrollment references, `face_embeddings`): Retained indefinitely for registered profiles.
- **Face Recognitions** (`face_recognitions`, per-event results): Unassigned rows (`profile_id IS NULL`) are pruned after 14 days if not reviewed; assigned rows follow the owning camera's event retention.
- **Notifications & Rule Matches**: Follow the same retention window as their parent event, since they have no independent value once the source event is pruned.
- **Recording Bookmarks**: Retained independently of `retention_days` by default, since a bookmark signals the user considered the footage worth keeping — actual video is still bound by Frigate's own recording retention.
- **Audit Log**: Retained for a minimum of 1 year regardless of event retention settings, to preserve a security trail.
- **Image Snapshots**: Managed via local disk policy; pruned automatically when disk usage exceeds 85%, in coordination with `cameras.retention_days` so higher-priority (longer-retention) cameras are pruned last.

---

## 5. Extension Points (Landed in Milestone 4)

The schema reserved these paths without restructuring, then landed them in §6:
- **Multi-site**: nullable `site_id` on `cameras`, `rules`, `audit_log`, and `face_profiles`, plus `sites`/`memberships` tables (see §6).
- **RBAC**: `users.role` plus a `permissions` join table backing the capability matrix (see §6).

---

## 6. Multitenancy (Milestone 4 — enforced)

Per ADR-009 (shared schema + `site_id` + Row-Level Security), tenancy is carried by a `site_id` scope with RLS as the backstop and API guards as primary enforcement. Nothing below is applied — all sketches are proposals.

```sql
-- PROPOSED — not applied
CREATE TABLE sites (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org VARCHAR(100) NOT NULL DEFAULT 'default',
    name VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- PROPOSED — not applied
CREATE TABLE memberships (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    rbac_role VARCHAR(20) NOT NULL, -- 'Owner', 'Site-Admin', 'Operator', 'Viewer'
    PRIMARY KEY (user_id, site_id)
);

-- PROPOSED — not applied
CREATE TABLE permissions (
    role VARCHAR(20) NOT NULL, -- RBAC role name
    capability VARCHAR(100) NOT NULL, -- e.g. 'cameras.manage', 'rules.edit', 'faces.enroll'
    PRIMARY KEY (role, capability)
);
```

### Per-table `site_id` plan

| Table | Tenant scope (enforced) |
|---|---|
| `cameras` | gets `site_id` directly (one site per camera) |
| `zones` | via parent camera (no own column; inherits camera's site) |
| `areas` | gets `site_id` directly (a grouping belongs to one site) |
| `camera_areas` | via the area (membership inherits the area's site; both sides must match, else 403) |
| `events` | via parent camera (partitioning unchanged; site resolved through `camera_id`) |
| `rules` | gets `site_id` directly (site-scoped rule sets) |
| `face_profiles` | global-per-site: profiles stay site-scoped (one enrollment per site) with rationale that identity tiers (`family`/`friend`/`service`/`unknown`) are household-specific and sharing them across sites would leak household membership |
| `users` | via `memberships` (no direct `site_id`; a user holds one RBAC role per site) |
| `audit_log` | gets `site_id` directly (per-tenant audit trail, 1-year retention retained) |

### RLS policies (enforced, migration `004_multitenancy`)

Policies bind `site_id` to `current_setting('app.site_id')` as the backstop for direct DB access. They bite only for non-owner connections: run `backend/prisma/restricted-role.sql` once as the migration superuser to create the least-privilege `sentinel_api` role (DML grants plus default privileges for future tables), then point the backend at it via `DATABASE_URL_APP` (`secrets/database_url_app.txt`, generated by `scripts/generate-secrets.sh`). `DbModule` prefers `DATABASE_URL_APP` when present and logs which principal it connected as; without it the owner connection applies and API guards remain the sole enforcement.

```sql
-- Enforced (migrations 004 + 009; audit_log additionally permits NULL site rows)
CREATE POLICY tenant_isolation ON cameras
    USING (site_id = NULLIF(current_setting('app.site_id', true), '')::uuid)
    WITH CHECK (site_id = NULLIF(current_setting('app.site_id', true), '')::uuid);
```

The request-scoped `app.site_id` setting is bound transaction-locally per request and per worker unit (`TenantService.transact` + `TenantInterceptor`): every statement in the unit runs inside one transaction with the setting applied, so pooled connections can never leak scope. `WITH CHECK` mirrors `USING`, which makes writes fail closed too — an unset context rejects inserts and updates instead of leaking them.

### Retention per site (extends §4)

Per-camera `retention_days` continue to govern event partitions; site-level retention is the max of its cameras' windows, and `audit_log.site_id` partitions review per site without changing the 1-year minimum.
