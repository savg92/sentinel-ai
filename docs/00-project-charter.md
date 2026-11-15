# 00 - Project Charter: Sentinel AI

## 1. Executive Overview

Sentinel AI is a modular, local-first, privacy-first AI home security platform that extends existing open-source surveillance software (such as Frigate NVR) rather than replacing it. Instead of rebuilding a Network Video Recorder (NVR), Sentinel AI leverages mature open-source projects for video ingestion, recording, object detection, and streaming, while focusing custom development on intelligent event interpretation, behavior analysis, automation, face recognition, and user experience.

The platform is built and maintained by a solo developer. Every architectural decision favors modularity, configuration over hardcoding, and incremental delivery so the system stays maintainable as it grows.

---

## 2. Core Philosophy & Design Principles

### 2.1 Local First
Recording, AI inference, playback, administration, and automation must function completely without internet connectivity. Internet access is required only for optional outbound services such as notifications and remote access.

### 2.2 Privacy First
Video feeds, snapshots, and AI vector embeddings remain strictly inside the local network. AI inference runs locally. Cloud integrations are explicitly opt-in with full transparency.

### 2.3 Extend Instead of Replace
Solved problems — such as RTSP stream decoding, HW-accelerated object detection, motion tracking, and WebRTC/HLS streaming — are delegated to Frigate and go2rtc. Sentinel AI consumes events and streams provided by these platforms rather than duplicating them.

### 2.4 Modular Architecture
Every major subsystem (face recognition provider, notification channels, threat analysis engines) adheres to well-defined interfaces allowing seamless swapping or feature disabling.

### 2.5 Configuration First
System behavior — rules, zones, thresholds, enabled features — is driven by configuration rather than hardcoded logic, so the platform can be adapted without code changes.

### 2.6 Event Driven
Everything meaningful in the system (detections, rule matches, notifications, recognitions) is modeled as an event. MQTT is the system's event bus; durable events are persisted to the event store before downstream processing, while ephemeral events (e.g. CPU/memory metrics) are not.

### 2.7 Hardware Profile Graceful Degradation
Sentinel AI automatically adapts its feature set to the hardware environment — from a Raspberry Pi 5 running basic detection up to an Intel i7 workstation with GPU/Coral TPU acceleration running face recognition and advanced behavior analysis.

---

## 3. Scope Boundaries

### Primary Goals
- 100% local operation without a mandatory internet connection.
- Hardware-agnostic scalability across low-power SBCs to high-end workstations.
- Plug-and-play event ingestion from Frigate NVR via MQTT and REST.
- Pluggable face recognition provider framework (Frigate-native by default; InsightFace, ArcFace, and future providers as alternatives).
- Behavioral analysis (standing detection, loitering, repeated boundary crossing) and configurable threat scoring.
- Configurable rule engine.
- Optional, decoupled notification channels (Telegram, email, push, and future SMS/Discord/Slack/webhooks) that never gate core recording or detection.
- Easy Docker Compose-based deployment and one-click updates.
- Open-source-first component selection wherever a mature solution already exists.

### Non-Goals
- Sentinel AI is **NOT** a new NVR engine — it does not decode RTSP raw frames or own recording/motion/object detection; those responsibilities belong to Frigate.
- Sentinel AI is **NOT** another Frigate, Shinobi, or Agent DVR clone.
- Sentinel AI is **NOT** a cloud surveillance platform or proprietary camera ecosystem.
- Sentinel AI does **NOT** enforce cloud subscriptions, vendor lock-in, or dependency on internet access for core functionality.

---

## 4. High-Level Architecture & Technology Stack

Video Sources → Frigate (NVR core) → MQTT/REST → Event Ingest Service → Event Store (PostgreSQL) → Behavior, Face, Notification, and Analytics services → Backend API → Frontend.

| Layer | Choice |
|---|---|
| Frontend | Next.js, TypeScript |
| Backend | NestJS |
| AI Services | Python, FastAPI |
| Database | PostgreSQL + pgvector (partitioned event history) |
| Cache / Queue | Redis, BullMQ (not the event bus) |
| Messaging | MQTT (system event bus) |
| Streaming | go2rtc (WebRTC preferred, MJPEG fallback) |
| Containers | Docker Compose |
| Reverse Proxy | Traefik |
| Monitoring | Built-in Health Service; optional Prometheus + Grafana, Uptime Kuma |

Full architectural rationale is captured in the ADRs (see §7) and `03-architecture.md`.

---

## 5. Security & Compliance Posture

- Authentication via JWT with refresh tokens; MFA (TOTP, `07-security.md` §2.6) enforced at login by the global policy, with per-user enrollment and admin reset.
- Passwords hashed with Argon2id.
- Role-based access control (RBAC) shipped in Milestone 4 (`07-security.md` §§2.4–2.5).
- Multi-site RBAC multitenancy landed in M4 (see ADR-009; pre-M4 deployments run single-admin).
- Secrets managed via environment variables and Docker Secrets, with Vault integration as a future option.
- Audit logging enabled from the outset.
- All video, embeddings, and inference stay on local infrastructure by default; any cloud integration is opt-in and disclosed.

---

## 6. Definition of Success

1. **Uninterrupted Local Recording & Detection**: Event analysis and local alerts continue working seamlessly during total ISP outages.
2. **Resource Scalability**: Successfully monitors 1–2 cameras on a Raspberry Pi 5 (lightweight rules, reduced AI) and 8+ cameras on Intel N100 or higher, with behavior analysis, notifications, and a rule engine.
3. **Camera Flexibility**: Integrates PoE RTSP, ONVIF, Wi-Fi RTSP, USB webcams, and repurposed Android/iPhone devices as interchangeable Video Sources.
4. **Pluggable Identity Engine**: Swapping face recognition backends (Frigate-native, InsightFace, ArcFace, future providers) requires zero code changes to core NestJS business logic.
5. **Build on Frigate, Not Around It**: Core NVR functionality (ingestion, recording, detection, streaming) is never duplicated in-house.
6. **Solo-Developer Maintainability**: Clean, decoupled interfaces, configuration-driven behavior, and concise living documentation allow incremental feature updates without system regression.
7. **Deployability**: Installable end-to-end via Docker Compose, with a documented one-click update path.

---

## 7. Roadmap Overview

Delivery is incremental across five milestones, each independently deployable:

| Milestone | Focus |
|---|---|
| 0 – Foundation | Frigate integration, camera onboarding, live streaming, recording, dashboard, health monitoring, Docker deployment |
| 1 – Intelligence | Rule engine, zones, notifications, event history, storage estimation |
| 2 – Behavior | Standing detection, loitering, repeated crossings, threat scoring |
| 3 – Identity | Face provider abstraction, enrollment, recognition, visitor history |
| 4 – Platform | Multi-site management, RBAC, MFA, plugin system, public API, integrations (+ tenant roles/view areas per ADR-009) |

Detailed scope per milestone lives in `10-roadmap.md`.

---

## 8. Quality & Validation Strategy

Sentinel AI follows a full testing pyramid — unit, integration, end-to-end, AI evaluation (precision/recall, false positive/negative rates), performance (1/2/4/8-camera load), reliability (outage/restart/power-loss recovery), security, and hardware validation across the defined hardware profiles — enforced via CI on every pull request. Full detail lives in `09-testing.md`.

---

## 9. Architecture Decision Records (ADRs)

The following ADRs must be authored early, as they lock in foundational, hard-to-reverse choices:

1. ADR-001 — Why Frigate is the NVR core.
2. ADR-002 — Event-driven architecture using MQTT plus a durable event store.
3. ADR-003 — Face recognition provider abstraction (Frigate-first, pluggable providers).
4. ADR-004 — PostgreSQL + pgvector with partitioning instead of TimescaleDB (initially).
5. ADR-005 — Hardware profiles and graceful feature degradation.
6. ADR-006 — go2rtc/WebRTC as the default live-streaming solution.
7. ADR-007 — Redis responsibilities (cache, queues, WebSocket fan-out).
8. ADR-008 — Local-first philosophy and optional cloud integrations.

---

## 10. Stakeholders & Ownership

Sentinel AI is designed, built, and maintained by a single developer acting as architect, implementer, and reviewer. This charter and its linked documents (`docs/`) serve as the primary coordination mechanism in place of a team, and are expected to stay current as the source of truth for scope and intent.
