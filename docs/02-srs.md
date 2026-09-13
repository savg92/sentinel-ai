# 02 - Software Requirements Specification (SRS)

## 1. Introduction

This Software Requirements Specification (SRS) details the functional, non-functional, interface, and system constraints for Sentinel AI. It implements the scope defined in `00-project-charter.md` and `01-prd.md`, and follows the architecture described in `blueprint.md` / `03-architecture.md`.

---

## 2. System Constraints & Assumptions

1. **Local Network Operating Environment**: All core services run in standard Docker containers managed via Docker Compose.
2. **Frigate Core Dependency**: Frigate NVR must be accessible via MQTT and HTTP REST endpoints. Frigate owns RTSP ingestion, recording, motion/object detection, tracking, and streaming (via go2rtc); Sentinel AI never re-implements these.
3. **MQTT Broker Dependency**: A running MQTT broker is required as the system's single event bus. No subsystem may use Redis or any other mechanism as a substitute event bus.
4. **Redis Dependency**: Redis must be available for caching, BullMQ background job queues, WebSocket fan-out, and rate limiting — not for durable event storage.
5. **Storage Requirements**: Host machine must provide persistent disk space for the PostgreSQL database (event history, face embeddings) and image snapshot storage; recordings themselves remain under Frigate's storage management.
6. **No Mandatory Internet Access**: All of the above must be satisfiable on a fully offline local network; only notification delivery and remote access may require outbound internet.

---

## 3. Functional Requirements

### 3.1 Event Ingestion Subsystem (EIS)
- **FR-EIS-01**: Must subscribe to Frigate MQTT topics (`frigate/events`, `frigate/stats`).
- **FR-EIS-02**: Must classify incoming events as **durable** (e.g. person detected, rule matched, notification sent, face recognized, recording bookmarked) or **ephemeral** (e.g. camera online/offline heartbeat, CPU/memory stats).
- **FR-EIS-03**: Durable events must be persisted to PostgreSQL durable event tables **before** dispatching to BullMQ downstream queues. Ephemeral events may be forwarded directly to consumers (e.g. the Health & Observability subsystem) without durable persistence.
- **FR-EIS-04**: Must handle temporary MQTT disconnects gracefully with automatic exponential backoff reconnection, and must not lose durable events buffered during a disconnect.

### 3.2 Rule Engine Subsystem (RES)
- **FR-RES-01**: Must allow users to define polygonal zones per camera (e.g. "Front Porch", "Driveway") via the dashboard, without editing configuration files directly.
- **FR-RES-02**: Must allow users to compose rules from object type, zone, time-of-day window, and threshold conditions, and to enable/disable rules independently.
- **FR-RES-03**: Must evaluate incoming durable events against active rules and emit a `RuleMatchedEvent` (itself a durable event) when conditions are satisfied.
- **FR-RES-04**: Rule definitions must be stored as configuration (database-backed), never hardcoded, so rule changes take effect without a service redeploy.

### 3.3 Behavior & Threat Analysis Subsystem (TAS)
- **FR-TAS-01**: Must calculate event duration by tracking bounding box movements and presence across frame timestamps.
- **FR-TAS-02**: Must trigger a `LoiteringEvent` when a person object remains inside a designated zone longer than `T_loiter` seconds.
- **FR-TAS-03**: Must detect repeated zone boundary crossings within a configurable time window and emit a `RepeatedCrossingEvent`.
- **FR-TAS-04**: Must assign a normalized Threat Score (0–100) using a dynamic rule matrix evaluating:
  - Base Object Risk (e.g. Person = 40, Car = 20)
  - Time-of-Day Multiplier (e.g., Night 01:00–05:00 = 1.5x)
  - Zone Priority Multiplier (e.g., Restricted Porch = 1.3x)
  - Identity Factor (e.g., Recognized Family = 0.1x, Unknown = 1.0x)

### 3.4 Face Recognition Provider Subsystem (FRS)
- **FR-FRS-01**: Must expose a generic REST/gRPC interface `IFaceProvider` for extracting face embeddings and performing distance matches, so providers can be swapped without changes to core business logic.
- **FR-FRS-02**: Default implementation must support Frigate native face detection/recognition snapshots.
- **FR-FRS-03**: Alternative implementation must support Python-based InsightFace (ArcFace 512-d vector output).
- **FR-FRS-04**: Embeddings must be queried using a `pgvector` HNSW index with Cosine or Euclidean distance.
- **FR-FRS-05**: Must support enrolling a face profile from one or more reference photos and assigning/rejecting unassigned face snapshots against enrolled profiles.
- **FR-FRS-06**: Must maintain a per-identity visitor history (first seen, last seen, visit count) derived from recognized-face durable events.

### 3.5 Notification Subsystem (NFS)
- **FR-NFS-01**: Must process notification payloads via BullMQ queue workers.
- **FR-NFS-02**: Must support outbound delivery via Telegram bot API, email (SMTP), and push notifications, each with image snapshot attachment where supported by the channel.
- **FR-NFS-03**: Must rate-limit notifications per zone/camera to prevent alert fatigue (e.g. maximum 1 alert per camera per 60 seconds unless threat score increases significantly).
- **FR-NFS-04**: A failure or outage in any notification channel must never block or degrade recording, detection, or rule evaluation.

### 3.6 Storage & Retention Subsystem (SRS-STORE)
- **FR-STORE-01**: Must estimate required disk space per camera based on resolution, bitrate, frame rate, and configured retention period, and surface this in the dashboard before storage fills up.
- **FR-STORE-02**: Event history tables must be partitioned (e.g. by time) to keep query performance stable as history grows.
- **FR-STORE-03**: Must support configurable retention jobs that prune event history and snapshots older than a configured age.

### 3.7 Backend API & Dashboard Subsystem (API)
- **FR-API-01**: Must expose a REST API for camera management, zone/rule configuration, event history queries (filterable by date, camera, threat score, identity, zone), and face enrollment.
- **FR-API-02**: Must expose a WebSocket channel (fanned out via Redis) for real-time event and health-status updates to the dashboard.
- **FR-API-03**: Must support adding a camera by supplying RTSP/ONVIF connection details, provisioning it in Frigate without requiring manual Frigate config edits.
- **FR-API-04**: Must provide a playback endpoint that proxies/links to Frigate-managed recordings for a given camera and time range.
- **FR-API-05 (enforced, see ADR-011)**: The dashboard must render all UI strings per the active locale (EN/ES/DE) with EN fallback, following the catalog and conventions in `12-localization.md`.

### 3.8 Health & Observability Subsystem (HOS)
- **FR-HOS-01**: Must report per-camera online/offline status, derived from Frigate heartbeat/ephemeral events.
- **FR-HOS-02**: Must report host-level CPU, memory, and disk usage, and AI service status (Behavior, Face, Rule Engine).
- **FR-HOS-03**: Must detect the active hardware profile (Development/Budget/Recommended/Performance) at startup and expose the resulting enabled/disabled feature set to the rest of the system and to the dashboard.
- **FR-HOS-04**: Should optionally expose metrics in a Prometheus-compatible format when the optional monitoring stack is enabled.

### 3.9 Multitenancy & RBAC (Milestone 4 — enforced, except broker MQTT ACLs)

- **FR-MT-01**: Must support site and membership management (create sites; invite/remove users per site with an RBAC role) (enforced; see ADR-009).
- **FR-MT-02**: Must enforce RBAC on every endpoint per the Owner/Site-Admin/Operator/Viewer capability matrix (enforced; see ADR-009).
- **FR-MT-03**: Must scope queries, streams, and WebSocket rooms by site/camera-zone view area, returning `403 site_forbidden` on cross-scope access (enforced; see ADR-009). Broker-side MQTT delivery ACLs remain proposed.
- **FR-MT-04**: Must record per-tenant audit entries carrying `audit_log.site_id` with the 1-year minimum retention retained (enforced; see ADR-009).

---

## 4. Non-Functional Requirements (NFR)

### 4.1 Performance & Latency
- **NFR-PERF-01**: Event processing latency from MQTT message receipt to Threat Score calculation must be $< 200\text{ ms}$.
- **NFR-PERF-02**: Live stream latency using WebRTC (go2rtc) must be $< 500\text{ ms}$, with automatic fallback to MJPEG when WebRTC is unavailable.
- **NFR-PERF-03**: Database vector similarity query response time must be $< 50\text{ ms}$ for a library of up to 10,000 enrolled faces.
- **NFR-PERF-04**: The system must sustain the camera counts specified per hardware profile (1–2 on Budget, 4–8 on Recommended, 8+ on Performance) without dropping durable events.

### 4.2 Reliability & Fault Tolerance
- **NFR-REL-01**: System must operate 24/7 without internet access; only notification delivery and remote access may degrade during an outage.
- **NFR-REL-02**: Power outage recovery: Container healthchecks must ensure auto-healing and a clean startup sequence (PostgreSQL → Redis → MQTT Ingestion → NestJS → Frontend).
- **NFR-REL-03**: The system must recover cleanly from camera disconnects, MQTT broker restarts, database restarts, and disk-full conditions without data corruption or manual intervention.

### 4.3 Security & Privacy
- **NFR-SEC-01**: Web dashboard passwords must be hashed using Argon2id with strict memory and time cost parameters.
- **NFR-SEC-02**: Session authentication must use JWT tokens with short expiry (15 minutes) and HTTP-only refresh tokens. Multi-factor authentication (TOTP, `07-security.md` §2.6) is enforced for enrolled users.
- **NFR-SEC-03**: Role-based access control (RBAC) is out of scope until Milestone 4; until then, the system operates in a single-admin-user model. (unchanged for current milestones; M4 target in §3.9)
- **NFR-SEC-04**: Secrets (API keys, credentials) must be sourced from environment variables or Docker Secrets, never hardcoded or committed to source control.
- **NFR-SEC-05**: Security-relevant actions (login, config changes, face enrollment, rule changes) must be written to an audit log from the first release.
- **NFR-SEC-06**: Video, snapshots, and face embeddings must never be transmitted outside the local network except through an explicitly user-enabled, opt-in integration.

### 4.4 Hardware & Portability
- **NFR-HW-01**: The system must run unmodified across all four defined hardware profiles (Development, Budget, Recommended, Performance), with feature availability — not core stability — as the only variable.
- **NFR-HW-02**: The system must not assume the presence of a GPU or Coral TPU; their absence must trigger degradation to CPU-based or reduced-accuracy pipelines rather than failure.

### 4.5 Localization & Language Support (enforced, see ADR-011)

- **NFR-LOC-01**: Switching the dashboard locale must apply without data loss or relogin.
- **NFR-LOC-02**: A missing locale key must fall back to EN and never render blank.

---

## 5. Interface Requirements

- **IR-01 (MQTT)**: Consumes `frigate/events` and `frigate/stats`; publishes Sentinel AI-originated durable events (e.g. rule matches, notifications sent) back onto MQTT so other local systems (e.g. Home Assistant, in future) can subscribe.
- **IR-02 (REST)**: Backend exposes a versioned REST API per FR-API-01; consumed by the Next.js frontend and, from Milestone 4, third-party integrations via a public API.
- **IR-03 (WebSocket)**: Backend exposes a WebSocket interface for live dashboard updates, fanned out via Redis pub/sub.
- **IR-04 (IFaceProvider)**: Internal REST/gRPC interface between the backend and any face recognition provider implementation (Frigate-native, InsightFace, future providers), per FR-FRS-01.
- **IR-05 (Notification Channels)**: Outbound integrations to Telegram Bot API, SMTP, and push notification services; each implemented as an independently-failing plugin behind a common notification interface.
- **IR-06 (Tenant Context, Milestone 4 — enforced)**: Site-scoped requests carry the `X-Site-ID` header validated against `memberships` (see ADR-009; FR-MT-02/FR-MT-03).
- **IR-07 (Dashboard Locale Negotiation, enforced, see ADR-011)**: The dashboard negotiates its locale via browser detection plus a persisted per-user manual switch; locale travels with the UI session, not per API call (the API stays locale-neutral).
