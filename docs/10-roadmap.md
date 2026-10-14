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
- _Status 2026-09-11: implemented (`backend/` NestJS + Prisma, `frontend/` Next.js, `ai-service/` FastAPI, compose stack, migrations + seed). Verified by `scripts/verify-stack.sh`; hardware-in-loop validation is a deployment runbook step._

## Milestone 1: Intelligence Engine
- [x] Polygon zone configuration interface on dashboard, backed by `/cameras/:id/zones` (FR-RES-01).
- [x] Rule engine supporting time-of-day, object-type, and zone-scoped rules, backed by `/rules` CRUD (FR-RES-02, FR-RES-04).
- [x] Threat scoring engine integration (`04-ai-design.md` §3), with per-event score breakdown stored for auditability.
- [x] Outbound notification channels: Telegram, Email, Push — with per-camera/zone rate limiting (FR-NFS-03) and channel configuration/test-send endpoints.
- [x] Storage estimation: per-camera disk usage/runway based on resolution, bitrate, and retention (FR-STORE-01).
- [x] Automated event history retention and partitioning cleanup jobs, configurable per camera (FR-STORE-03).
- [x] Dashboard locale coverage EN/ES/DE per ADR-011 (localization spec + implementation, see `12-localization.md`).
- _Status 2026-09-11: implemented (zones/rules/notifications/retention modules, BullMQ scoring chain with zone multipliers, dashboard pages). Verified by `scripts/verify-stack.sh`; hardware-in-loop validation is a deployment runbook step._

## Milestone 2: Advanced Behavioral Analytics
- [x] Dwell time and loitering detection pipeline.
- [x] Standing detection analytics.
- [x] Repeated boundary crossing counter.
- [x] Dynamic threat score adjustments based on movement behavior (behavior multiplier, `04-ai-design.md` §3).
- [x] AI evaluation benchmark suite established (labeled clip set, precision/recall/false-positive tracking per `09-testing.md` §2.4) — behavior models don't ship without a baseline to regress against.
- _Status 2026-09-11: implemented (`ai-service` track engine + `benchmarks/` suite with stored baseline, backend behavior-first pipeline with `behavior_logs`, event detail page). Verified by `scripts/verify-stack.sh`; hardware-in-loop validation is a deployment runbook step._

## Milestone 3: Identity & Facial Recognition
- [x] `IFaceProvider` abstraction interface implementation.
- [x] Frigate-native face snapshot parser driver (Recommended-tier default).
- [x] Standalone Python InsightFace (ArcFace 512-d vector) driver (Performance-tier default).
- [x] Face profile enrollment UI (uploading photo, tagging names/roles, mapping to identity tier per `05-data-model.md` §3.4).
- [x] Unassigned face review queue for manual assign/reject (PRD US-05).
- [x] Visitor history per identity: first seen, last seen, visit count (FR-FRS-06) — explicitly named in the blueprint's Milestone 3 scope and previously missing from this roadmap.
- [x] Face recognition accuracy benchmarking across lighting/angle conditions, per provider (`04-ai-design.md` §5).
- _Status 2026-09-11: implemented (Haar + 512-d descriptor local driver with vendored cascade, lazy InsightFace driver, pgvector HNSW cosine match, enrollment/review/history APIs + dashboard, matching benchmark at 99.5%). Verified by `scripts/verify-stack.sh`; hardware-in-loop validation is a deployment runbook step._

## Milestone 4: Enterprise & Platform Expansion
- [x] Multi-site management on the single-host Compose topology (logical sites via `site_id`; remote Frigate nodes bridged per `08-deployment.md` §3.1; multi-host full-Sentinel fleets are an explicit non-goal).
  - [x] Tenant roles landed (Owner/Site-Admin/Operator/Viewer) per `07-security.md` §2.4.
  - [x] View-area scoping (Site × Camera-Zone × Data-class) per `07-security.md` §2.5.
  - [x] RLS groundwork (sites/memberships/permissions + policies) per `05-data-model.md` §6.
  - [x] Per-tenant audit (`audit_log.site_id`, 1-year retention) per `05-data-model.md` §6.
- [x] Fine-grained Role-Based Access Control (RBAC), replacing the single-admin model.
  - [x] Tenant contracts (`X-Site-ID` header, 403 matrix, WS rooms) per `06-api-spec.md` §1.0/1.8 and ADR-009.
- [x] Multi-Factor Authentication (MFA) setup (TOTP enrollment + login second step, `07-security.md` §2.6).
- [x] Broker MQTT ACLs with per-site claims (`sentinel/<site>/#` namespaces, `acl.conf` pattern confinement, `mqtt-add-site-user.sh` edge credentials, HA namespace subscription).
- [x] Additional notification channels: SMS, Discord, Slack, MQTT, generic Webhooks.
- [x] Home Assistant native integration component, consuming the `sentinel/events/*` MQTT topics already published from M1 onward (`06-api-spec.md` §3).
- _Status 2026-09-11 (M4 platform services): channels + HA integration implemented; hardening items (multitenancy/RBAC/MFA/SDK/CLI-MCP) landed 2026-09-12, see status below._
- _Status 2026-09-12 (M4 backend + specs complete): multitenancy enforcement, TOTP MFA, plugin SDK, CLI/MCP, i18n implementation, per-site MQTT, analytics, event filters. Verified by `scripts/verify-stack.sh` (ALL GREEN); hardware-in-loop validation is a deployment runbook step._
- _Status 2026-09-13 (hardening): refresh rotation with reuse detection, password change, ai-service token gate, tamper-evident audit chain, identity-tier rescoring, camera presence, bookmark-aware prune with snapshot janitor, users management + CLI, Redis throttling, correlation IDs, boot-level auth matrix and journey suites. Verified by `scripts/verify-stack.sh` (ALL GREEN)._
- _Status 2026-09-13 (live verification on OrbStack): full stack booted (postgres 18, redis, mosquitto, backend, ai-service, frigate, frontend). Proven live: migrations + partitioning + RLS enforcement + restricted role, seed, JWT+MFA login loop, camera/zone/rule CRUD with site isolation (cross-site 403s), MQTT ingest → behavior → threat scoring with breakdowns, WS rooms + handshake drops, audit hash chain verify, password rotation, channel validation 400s, PTZ 400 without ONVIF, reindex, CLI + dashboard. Live-found fixes: `gen()` filename bug, redis directive, pg18 volume layout, DATABASE_URL export for migrate, ai_service_token mount, RLS `WITH CHECK` + transaction-scoped `app.site_id`, UUID-safe lookups, JWT publicKey registration, identity-scoped NoSite routes, audit DbModule import, validation 400s, hex secrets for URLs. Known environment constraint: OrbStack on macOS 26 cannot read bind mounts under Desktop/Documents (privacy) — run from a permitted path or grant Full Disk Access._
- _Status 2026-10-13 (re-verification from new location + partition-cliff fix): migration `010_partitions` (`ensure_event_partition()` + 5-year window; retention worker maintains current + next 2 months), `return await` fix for a real process-killing bug where `return promise` inside `try` bypassed `catch` (reproduced in unit test), MQTT `.catch()` backstop, `unhandledRejection` log-don't-crash handler, poison-job guard in pipeline worker. Live proof: synthetic Frigate event → score 72 with breakdown, process survives, audit chain verifies._
- _Status 2026-10-14 (UX + session hardening, 30/30 browser workflows): login redirects, sidebar logout with server revoke, site picker with single-site auto-select, MFA status endpoint, precise unset-vs-rejected 403s, zone close affordance, silent creates surface errors, membership UUID 400s, expired sessions fully log out. Live-found: refresh-rotation race (concurrent retries tripped theft response) fixed via replacedBy chain-following + serialized client refresh; Secure-cookie flag environment-driven (broke plain-HTTP refresh); login throttle shapes e2e retries._
- [x] Plugin extension SDK and public REST/gRPC API.
  - [x] Channel plugin SDK (`ChannelPlugin` registry, config-time validation) per ADR-012; public REST stays versioned under `/api/v1`.
  - [x] Agent CLI surface (`sentinel` commands, `--format` default `json`) per `11-agent-interface.md` §§1–4 and ADR-010.
  - [x] Agent MCP stdio tool surface (`sentinel_*` tools) per `11-agent-interface.md` §5 and ADR-010.

---

## 2. Traceability

Each milestone's checklist items map to functional requirements in `02-srs.md`, user stories in `01-prd.md`, and endpoints in `06-api-spec.md`. Where a blueprint-named deliverable (e.g. storage estimation, visitor history) was previously missing from a milestone, it has been added here rather than left implicit.
