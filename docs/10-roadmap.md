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
- _Status 2026-10-14 (mandatory MFA + watch + sites UI, 37/37 browser workflows W0–W11): `MFA_ENFORCE=true` default — password-valid but unenrolled logins get `mfaSetupRequired` + secret and must enroll before any token; `mfa/setup` + `mfa/enable` accept the pre-auth `mfaToken` (`@Public`, token-is-the-auth) after the global guard 401'd them; login UI completes setup inline; site switch fully reloads scoped data; `/watch` grid + `/watch/[id]` single view with PiP control; site creation UI on Users page; `GET /cameras/:id/mjpeg` go2rtc proxy (`GO2RTC_URL`); `api()` no longer throws unhandled on unreachable/CORS-blocked backends. Live-found: backend/frontend containers recreated without `CORS_ORIGINS` silently preflight-blocked everything (suite fix: always pass env on recreate); e2e W6 clean-proof and W9 logins rewritten for enforcement (clean = `mfaSetupRequired`, not a token); suite leaves admin MFA-disabled so runs stay hermetic. Backend 91/91, frontend tsc + locale tests clean, compose config valid._
- _Status 2026-10-14 (site creation + audit immutability, 38/38 browser workflows): `POST /sites` is now picker-independent (`@NoSite`, authorized by `users.manage` held in any site) and grants the creator Owner of the new site, auto-switching the UI into it — previously it 403'd whenever the picker was empty or on a foreign site. Bootstrap preserved: zero-membership creators also keep Owner on the default site (their only access path was `bootstrapRole`, which a first membership would silently end — caught live when `admin` lost default access). Audit forensics fix: `audit_log.user_id` was `ON DELETE SET NULL`, so deleting an authenticated user rewrote their login rows and broke the hash chain (migration 012 drops the FK; three rows surgically repaired; `verify` green at 478). Regression test pins the stored-row re-verification invariant. Backend 92/92 (incl. new test), e2e 38/38 with a verified W9 MFA-cleanup check._
- _Status 2026-10-14 (camera onboarding + live Frigate, 38/38 re-verified): duplicate camera names were a raw 500 — now a 409 with guidance, and the UI surfaces backend 400/409/422 messages. Display names are per-site: first claim keeps the clean Frigate key, collisions fall back to `<site8>_<slug>` (check-then-create, because the RLS transaction aborts on any violation so exception-retry 500'd). Camera URL edits now re-provision Frigate instead of only fixing the Sentinel row. Live: Frigate started (was down), phone `38d99320_phone` streaming at 5fps excellent, `detect.enabled: true` set globally (off by default). Gitignored `.env` pins `CORS_ORIGINS`/`NEXT_PUBLIC_*` so plain compose recreates stop silently breaking the dashboard. Real-person detection loop awaits a human in frame._
- _Status 2026-10-14 (Watch actually plays, 38/38 re-verified): the player was a `<video>` with no `src` and no signaling JS — a permanent black screen with a fallback that could never trigger. Live view is now MJPEG-primary through `GET /cameras/:id/mjpeg`, which re-emits Frigate `latest.jpg` snapshots ~2fps (proven: 519KB/10 frames over the public endpoint). go2rtc path removed: 8555 is WebRTC-only (ECONNRESET), embedded go2rtc ships zero streams, and restreams pull a second source connection phone apps refuse. Bonus: zero per-camera Frigate config needed for Watch. Backend 95/95, e2e 38/38 (W10 now asserts the rendered media element)._
- _Status 2026-10-14 (view tokens, 39/39): browser `<img>` tags cannot send `Authorization` (and cross-origin cookies are SameSite-blocked), so the proxy 401'd every image — the black screen. `GET /cameras/:id/mjpeg-token` mints a 10-minute camera+site-bound HMAC token over the authed API; `:id/mjpeg` is `@Public` with mandatory `?t=` (403 without, 400 on wrong camera — all proven live). Player mints on mount and re-mints on retry. Debugging saga: the 200-mint succeeding while no image appeared was a Frigate-less e2e camera correctly returning 400 — W10 now asserts the behavioral contract (mint 200, stream 200-multipart or graceful 400) instead of pixels. Backend 97/97 (incl. view-token spec)._
- _Status 2026-10-14 (cameras page rework, 42/42): add form is now behind an Add-camera toggle (collapsed by default) with an in-form guide (same-network, IP Webcam RTSP/MJPEG URL formats, source-type picker, Watch-before-Events, per-site unique names); list rows have inline Edit (name/URL) and two-step Delete. E2E W1b covers create→rename→delete on an isolated camera. Backend 97/97 unaffected (no backend change this round)._
- _Status 2026-10-14 (ONVIF discovery, 42/42): `POST /cameras/discover/onvif` walks GetCapabilities → GetProfiles → GetStreamUri with the existing WSSE SOAP infra (namespace-tolerant parsing, `cameras.manage`-gated since answers can carry stream credentials). Proven live against the phone: returned its RTSP URL + `h264_aac_1920x1080` profile. The add form has a Discover section (host/port/user/pass) that fills the Stream URL. Backend 99/99 (incl. discovery specs)._
- _Status 2026-10-14 (Frigate presence + edit prefill, 42/42): list rows carry `inFrigate` (best-effort from Frigate `/api/stats`) with a live/not-configured badge — the dashboard now answers "why no picture" itself; `GET /cameras/:id` redacts like list (consistency); edit prefills the stored redacted URL and only sends on change; manual-URL section headed; helpNote states the frigate.yml step honestly. Also wired the operator's second phone view (`phone_a52`, MJPEG) into Frigate. Backend 100/100._
- _Status 2026-10-14 (ONVIF instructions, 42/42): the "find it for me" toggle expanded into bare fields — it now explains what to enter (same address as the stream, usually the HTTP port, plus login) in EN/ES/DE._
- _Status 2026-10-14 (cameras UX simplification, 42/42): add form reduced to name + URL + Add with a 3-step guide — source dropdown removed (backend defaults sensibly; ONVIF-ness comes from saved details), ONVIF discovery tucked behind a "find it for me" toggle, and pasting an `/onvif/` control URL warns inline that it can never show video. Detail page: PTZ renders only when ONVIF is configured, ONVIF form behind a show/hide toggle with host/user prefilled. 18 dead locale keys removed across EN/ES/DE._
- _Status 2026-10-14 (camera detail lookup, 42/42): detail pages guessed the name from the site-filtered list, so any cross-site/wrong-site view showed a raw UUID title. New `GET /cameras/:id` resolves directly (200+name same-site, 403 cross-site, 404 unknown — all proven live); both detail pages use it and show precise errors instead of id fallbacks._
- _Status 2026-10-14 (MJPEG for UDP-only phone): progressive green/pink macroblocks were UDP loss + long GOP; the app has no TCP RTSP (tried, zero frames) so H264 was unfixable server-side. Frigate input switched to MJPEG-over-HTTP (independent frames — corruption impossible; needs `input_args` restated without `-rtsp_transport`, which is invalid for HTTP and kills ffmpeg). Live at 5.1fps/excellent, detector active, Sentinel row aligned to the same URL. Residual phone-side advice (720p, 5GHz, no battery-throttling) stands._
- [x] Plugin extension SDK and public REST/gRPC API.
  - [x] Channel plugin SDK (`ChannelPlugin` registry, config-time validation) per ADR-012; public REST stays versioned under `/api/v1`.
  - [x] Agent CLI surface (`sentinel` commands, `--format` default `json`) per `11-agent-interface.md` §§1–4 and ADR-010.
  - [x] Agent MCP stdio tool surface (`sentinel_*` tools) per `11-agent-interface.md` §5 and ADR-010.

---

## 2. Traceability

Each milestone's checklist items map to functional requirements in `02-srs.md`, user stories in `01-prd.md`, and endpoints in `06-api-spec.md`. Where a blueprint-named deliverable (e.g. storage estimation, visitor history) was previously missing from a milestone, it has been added here rather than left implicit.
