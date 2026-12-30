# Sentinel AI 🛡️

**Modular, Local-First, Privacy-First AI Home Security Platform**

Sentinel AI is an intelligent, local-first home security platform designed to extend existing open-source surveillance tools (specifically **Frigate NVR**) rather than replacing them. Instead of rebuilding video ingestion, camera management, or object detection, Sentinel AI acts as an event interpretation layer, adding behavioral analysis, threat scoring, face recognition abstractions, rule automation, and a modern dashboard.

---

## 🎯 Project Vision

- **Local First**: Runs entirely on your local network without cloud dependency — recording, detection, rule evaluation, and the dashboard all work offline. Only notifications and optional remote access require internet.
- **Privacy First**: Video, snapshots, and AI embeddings never leave your network except through an explicit, opt-in integration.
- **Extend, Don't Replace**: Builds directly on mature tools like Frigate and go2rtc rather than re-implementing ingestion, recording, or detection.
- **Modular & Hardware Agnostic**: Swap face recognition providers without touching business logic, and scale features automatically across four hardware profiles — Development, Budget (e.g. Raspberry Pi 5), Recommended (e.g. Intel N100), and Performance (GPU/TPU-equipped).

---

## 🏗️ Core Architecture Overview

```mermaid
flowchart TD
    CAM["Video Sources<br/>(RTSP / USB / ONVIF / Smartphones)"] --> FRIGATE["Frigate NVR<br/>(Ingestion, Detection, Streaming via go2rtc)"]
    FRIGATE -->|MQTT + REST| INGEST["Event Ingest Service"]
    INGEST --> STORE[("Event Store<br/>PostgreSQL + pgvector")]

    STORE --> BEHAVIOR["Behavior Service"]
    STORE --> FACE["Face Provider<br/>(Pluggable)"]
    STORE --> RULES["Rule Engine"]
    STORE --> NOTIFY["Notification Service"]
    STORE --> ANALYTICS["Analytics Service"]
    STORE --> RETENTION["Storage & Retention Service"]
    STORE --> HEALTH["Health & Observability Service"]

    BEHAVIOR -.->|feeds| RULES
    FACE -.->|feeds| RULES
    RULES -->|threat score + rule matches| NOTIFY

    BEHAVIOR --> API["Backend API (NestJS)"]
    FACE --> API
    RULES --> API
    NOTIFY --> API
    ANALYTICS --> API
    RETENTION --> API
    HEALTH --> API

    API -->|REST + WebSockets| WEB["Frontend (Frigate web fork + Sentinel)"]
```

A given detection event flows *sequentially* through Behavior → Face → Rule Engine → Threat Scoring → Notifications (see `03-architecture.md` §1.2); the diagram above shows the deployable components, which run as independently-scalable services rather than one monolith.

---

## 📚 Project Documentation Index

All system documentation, architecture decision records, and specification manuals are maintained in the [`docs/`](./docs) folder:

### Core Documentation
1. [00 Project Charter](./docs/00-project-charter.md) — Vision, design principles, scope, security posture, and success criteria.
2. [01 Product Requirements (PRD)](./docs/01-prd.md) — Personas, non-functional requirements, user stories, hardware tiers, milestone traceability.
3. [02 Software Requirements (SRS)](./docs/02-srs.md) — Functional/non-functional requirements, interface requirements, system constraints.
4. [03 System Architecture](./docs/03-architecture.md) — Component and event-flow diagrams, tech stack, subsystem responsibilities.
5. [04 AI Pipeline & Behavior Design](./docs/04-ai-design.md) — Threat scoring algorithm, loitering/standing/crossing detection, face provider abstraction, AI evaluation criteria.
6. [05 Data Model Specification](./docs/05-data-model.md) — Postgres schema, pgvector embeddings, rules/notifications/audit tables, partitioning and retention.
7. [06 API & Messaging Specification](./docs/06-api-spec.md) — REST endpoints (cameras, zones, rules, faces, notifications), WebSocket events, MQTT topic scheme.
8. [07 Security & Privacy Specification](./docs/07-security.md) — JWT/RS256 auth, Argon2id, authorization model, secrets management, audit logging.
9. [08 Deployment & Infrastructure](./docs/08-deployment.md) — Docker Compose, TLS via Traefik, secrets, hardware-profile overrides, update strategy.
10. [09 Testing Strategy](./docs/09-testing.md) — Full testing pyramid: unit, integration, E2E, AI evaluation, performance, reliability, security, hardware validation.
11. [10 Product Roadmap](./docs/10-roadmap.md) — Milestone breakdown from Foundation (M0) to Platform (M4).
12. [11 Agent Interface](./docs/11-agent-interface.md) — Agent-operable CLI commands plus stdio MCP tool mirror with contract mapping (implemented: `cli/`).
13. [12 Dashboard Localization](./docs/12-localization.md) — EN/ES/DE UI string inventory, locale strategy, and key/format conventions (implemented in `web/src/sentinel`).

### Architecture Decision Records (ADRs)
- [ADR-001: Frigate as NVR Core](./docs/adr/ADR-001-frigate.md)
- [ADR-002: Event-Driven Architecture via MQTT & PostgreSQL](./docs/adr/ADR-002-event-driven.md)
- [ADR-003: Face Recognition Provider Abstraction](./docs/adr/ADR-003-face-provider.md)
- [ADR-004: PostgreSQL + pgvector vs TimescaleDB](./docs/adr/ADR-004-storage.md)
- [ADR-005: Hardware Profiles & Graceful Feature Degradation](./docs/adr/ADR-005-hardware-profiles.md)
- [ADR-006: go2rtc / WebRTC for Low-Latency Streaming](./docs/adr/ADR-006-live-streaming.md)
- [ADR-007: Redis Responsibilities & Boundaries](./docs/adr/ADR-007-redis-responsibilities.md)
- [ADR-008: Local-First Philosophy & Optional Outbound Services](./docs/adr/ADR-008-local-first.md)
- [ADR-009: Shared-Schema Multitenancy with site_id + Row-Level Security](./docs/adr/ADR-009-multitenancy.md)
- [ADR-010: Agent Interface — Spec a `sentinel` CLI plus a stdio MCP Tool Mirror](./docs/adr/ADR-010-agent-interface.md)
- [ADR-011: Dashboard UI Localization — EN Default with ES + DE Additive Set](./docs/adr/ADR-011-i18n.md)
- [ADR-012: In-Process Channel Plugin SDK (No Dynamic Loading)](./docs/adr/ADR-012-plugins.md)

> These are authored as a Milestone 0 deliverable (see `10-roadmap.md`) since they lock in decisions that are expensive to reverse later.

---

## ⚡ Tech Stack Summary

- **Frontend**: Forked Frigate web UI (React + Vite), with Sentinel AI at `/sentinel/*`
- **Backend API**: NestJS, TypeScript, BullMQ
- **AI Services**: Python 3.11+, FastAPI, OpenCV, PyTorch / InsightFace
- **Database**: PostgreSQL 18+ with `pgvector` extension
- **Cache / Job Queue**: Redis (cache, BullMQ, WebSocket fan-out, rate limiting — never the event bus)
- **Event Bus / Video Stream**: MQTT (Mosquitto), go2rtc (integrated with Frigate)
- **Deployment**: Docker Compose, Traefik (TLS termination)
- **Monitoring**: Built-in Health Service; optional Prometheus + Grafana, Uptime Kuma (disabled by default)

---

## 🚀 Quick Start

Detailed instructions are available in [`docs/08-deployment.md`](./docs/08-deployment.md).

The stack is runtime-agnostic (Docker Compose or rootless Podman) and all
server-, hardware-, and camera-specific settings live in one gitignored
`.env.host` file (see [`.env.host.example`](./.env.host.example)):

```bash
git clone https://github.com/savg92/sentinel-ai.git
cd sentinel-ai

cp .env.host.example .env.host   # set your host address, ports, runtime, cameras
./scripts/install.sh             # idempotent: secrets, config, stack, cameras, admin
```

`install.sh` generates all secrets and `.env`, renders the host-specific
Frigate/Traefik/compose files, starts the stack, registers the cameras, and
syncs Frigate's admin password with `secrets/admin_password.txt`. Re-running it
is safe. For a manual Docker-only development start:

```bash
./scripts/generate-secrets.sh
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d
```

Once running, the dashboard is available at the `https://<HOST_ADDR>:<HTTPS_PORT>`
configured in `.env.host` (signed by the generated local CA — trust `config/traefik/certs/local-ca.crt` on client devices; see `docs/08-deployment.md` §4).

---

## 📄 License

Open-source under the [MIT License](LICENSE).
