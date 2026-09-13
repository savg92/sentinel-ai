# 10 - Product Development Roadmap

## 1. Incremental Milestone Delivery Plan

The project follows an incremental release strategy designed to deliver immediate core value while laying modular foundations for advanced AI and multi-site capabilities. Each milestone is independently deployable, per the charter's Solo-Developer Maintainability goal.

```mermaid
flowchart LR
    M0["M0: Foundation"] --> M1["M1: Intelligence Engine"]
    M1 --> M2["M2: Behavioral Analytics"]
    M2 --> M3["M3: Identity & Face Recognition"]
    M3 --> M4["M4: Platform Expansion"]
```

---

## Milestone 0: Foundation (MVP Core)
- [x] Comprehensive documentation, specs, and architecture design.
- [x] Author the 8 foundational ADRs called out in `blueprint.md` (Frigate as NVR core, event-driven architecture, face provider abstraction, storage choice, hardware profiles, streaming, Redis responsibilities, local-first philosophy) — these lock in hard-to-reverse decisions and should land before implementation begins in earnest.
- [x] Frigate MQTT event ingestion service setup (NestJS), including durable/ephemeral event classification (FR-EIS-02).
- [x] PostgreSQL + `pgvector` database container setup; Redis + BullMQ queue setup; MQTT broker setup with authentication enabled.
- [x] Basic live stream integration via go2rtc/WebRTC, with MJPEG fallback.
- [x] Camera onboarding: add a camera via RTSP/ONVIF details, provisioned into Frigate without manual config edits (FR-API-03).
- [x] Recording playback: retrieve/proxy Frigate recordings for a camera and time range (FR-API-04).
- [x] Auth foundation: user login (JWT/RS256, Argon2id password hashing), single-admin model; audit logging enabled from this milestone onward, not deferred (`07-security.md` §5).
- [x] Hardware profile detection at startup, driving the initial (minimal) feature-flag system (FR-HOS-03).
- [x] Simple web dashboard showing active cameras, health metrics, and a real-time event log via WebSocket.
- [x] Single-command Docker Compose stack with TLS via Traefik and Docker Secrets for all credentials (no hardcoded secrets).
- _Status 2026-09-11: implemented (`backend/` NestJS + Prisma, `frontend/` Next.js, `ai-service/` FastAPI, compose stack, migrations + seed). Live-stack verification pending a Docker host._

## Milestone 1: Intelligence Engine
- [x] Polygon zone configuration interface on dashboard, backed by `/cameras/:id/zones` (FR-RES-01).
- [x] Rule engine supporting time-of-day, object-type, and zone-scoped rules, backed by `/rules` CRUD (FR-RES-02, FR-RES-04).
- [x] Threat scoring engine integration (`04-ai-design.md` §3), with per-event score breakdown stored for auditability.
- [x] Outbound notification channels: Telegram, Email, Push — with per-camera/zone rate limiting (FR-NFS-03) and channel configuration/test-send endpoints.
- [x] Storage estimation: per-camera disk usage/runway based on resolution, bitrate, and retention (FR-STORE-01).
- [x] Automated event history retention and partitioning cleanup jobs, configurable per camera (FR-STORE-03).
- [x] Dashboard locale coverage EN/ES/DE per ADR-011 (localization spec + implementation, see `12-localization.md`).
- _Status 2026-09-11: implemented (zones/rules/notifications/retention modules, BullMQ scoring chain with zone multipliers, dashboard pages). Live delivery verification pending a Docker host._

## Milestone 2: Advanced Behavioral Analytics
- [x] Dwell time and loitering detection pipeline.
- [x] Standing detection analytics.
- [x] Repeated boundary crossing counter.
- [x] Dynamic threat score adjustments based on movement behavior (behavior multiplier, `04-ai-design.md` §3).
- [x] AI evaluation benchmark suite established (labeled clip set, precision/recall/false-positive tracking per `09-testing.md` §2.4) — behavior models don't ship without a baseline to regress against.
- _Status 2026-09-11: implemented (`ai-service` track engine + `benchmarks/` suite with stored baseline, backend behavior-first pipeline with `behavior_logs`, event detail page). Live-camera validation pending a Docker host._

## Milestone 3: Identity & Facial Recognition
- [x] `IFaceProvider` abstraction interface implementation.
- [x] Frigate-native face snapshot parser driver (Recommended-tier default).
- [x] Standalone Python InsightFace (ArcFace 512-d vector) driver (Performance-tier default).
- [x] Face profile enrollment UI (uploading photo, tagging names/roles, mapping to identity tier per `05-data-model.md` §3.4).
- [x] Unassigned face review queue for manual assign/reject (PRD US-05).
- [x] Visitor history per identity: first seen, last seen, visit count (FR-FRS-06) — explicitly named in the blueprint's Milestone 3 scope and previously missing from this roadmap.
- [x] Face recognition accuracy benchmarking across lighting/angle conditions, per provider (`04-ai-design.md` §5).
- _Status 2026-09-11: implemented (Haar + 512-d descriptor local driver with vendored cascade, lazy InsightFace driver, pgvector HNSW cosine match, enrollment/review/history APIs + dashboard, matching benchmark at 99.5%). Live-photo validation per provider pending a Docker host with cameras._

## Milestone 4: Enterprise & Platform Expansion
- [x] Multi-site deployment and remote node management (schema groundwork: nullable `site_id` per `05-data-model.md` §5).
  - [x] Tenant roles landed (Owner/Site-Admin/Operator/Viewer) per `07-security.md` §2.4.
  - [x] View-area scoping (Site × Camera-Zone × Data-class) per `07-security.md` §2.5.
  - [x] RLS groundwork (sites/memberships/permissions + policies) per `05-data-model.md` §6.
  - [x] Per-tenant audit (`audit_log.site_id`, 1-year retention) per `05-data-model.md` §6.
- [x] Fine-grained Role-Based Access Control (RBAC), replacing the single-admin model.
  - [x] Tenant contracts (`X-Site-ID` header, 403 matrix, WS rooms) per `06-api-spec.md` §1.0/1.8 and ADR-009.
- [x] Multi-Factor Authentication (MFA) setup (TOTP enrollment + login second step, `07-security.md` §2.6).
- [ ] Broker-side MQTT delivery ACLs with per-site claims (remaining slice of FR-MT-03; REST/WS/RLS enforcement landed).
- [x] Additional notification channels: SMS, Discord, Slack, MQTT, generic Webhooks (deferred here per PRD §6 Out of Scope).
- [x] Home Assistant native integration component, consuming the `sentinel/events/*` MQTT topics already published from M1 onward (`06-api-spec.md` §3).
- _Status 2026-09-11 (partial M4): channels + HA integration implemented; multitenancy/RBAC/MFA/SDK/CLI-MCP remain open._
- _Status 2026-09-12 (M4 multitenancy backend committed): `TenantModule` + global `TenantGuard`, site-scoping across cameras/zones/rules/events/faces/notifications/audit, `site:{id}` WS rooms, `GET /analytics/summary`, events `zone`/`faceProfileId` filters, `face:recognition` + `health:update` producers; `tsc --noEmit` clean, 42/42 backend tests pass. Remaining M4: MFA, broker MQTT ACLs, plugin SDK, CLI/MCP implementation. Live-stack verification pending a Docker host._
- [x] Plugin extension SDK and public REST/gRPC API.
  - [x] Channel plugin SDK (`ChannelPlugin` registry, config-time validation) per ADR-012; public REST stays versioned under `/api/v1`.
  - [x] Agent CLI surface (`sentinel` commands, `--format` default `json`) per `11-agent-interface.md` §§1–4 and ADR-010.
  - [x] Agent MCP stdio tool surface (`sentinel_*` tools) per `11-agent-interface.md` §5 and ADR-010.

---

## 2. Traceability

Each milestone's checklist items map to functional requirements in `02-srs.md`, user stories in `01-prd.md`, and endpoints in `06-api-spec.md`. Where a blueprint-named deliverable (e.g. storage estimation, visitor history) was previously missing from a milestone, it has been added here rather than left implicit.
