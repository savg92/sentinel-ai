# Sentinel AI 🛡️

**Modular, Local-First, Privacy-First AI Home Security Platform**

Sentinel AI is an intelligent, local-first home security platform designed to extend existing open-source surveillance tools (specifically **Frigate NVR**) rather than replacing them. Instead of rebuilding video ingestion, camera management, or object detection, Sentinel AI acts as an event interpretation layer, adding behavioral analysis, threat scoring, face recognition abstractions, rule automation, and a modern dashboard.

---

## 🎯 Project Vision

- **Local First**: Runs entirely on your local network without cloud dependency.
- **Privacy First**: Video streams and AI embeddings never leave your network.
- **Extend, Don't Replace**: Builds directly on mature tools like Frigate and go2rtc.
- **Modular & Hardware Agnostic**: Easily swap face recognition providers or scale features down to fit lower-power single-board computers (e.g., Raspberry Pi 5).

---

## 🏗️ Core Architecture Overview

```
Video Sources (RTSP / USB / ONVIF / Smartphones)
                  │
                  ▼
            Frigate NVR
            (Ingestion, Detection, Streaming via go2rtc)
                  │
             MQTT + REST
                  │
                  ▼
         Event Ingest Service
                  │
                  ▼
        Event Store (PostgreSQL + pgvector)
                  │
    ┌─────────────┼──────────────┬───────────────┬───────────────┐
    ▼             ▼              ▼               ▼               ▼
Behavior      Face Provider  Rule Engine     Notification    Analytics
Service       (Pluggable)    (Threat         Service         Service
                              Scoring)
    │             │              │               │               │
    └─────────────┴──────────────┴──────┬────────┴───────────────┘
                                         ▼
                               Backend API (NestJS)
                                         │
                                REST + WebSockets
                                         │
                                         ▼
                                Frontend (Next.js)
```

Storage & Retention and Health & Observability services run alongside the above, handling per-camera storage estimates/retention jobs and hardware-profile-driven feature flags respectively. For a given detection event, processing is **sequential** — Behavior → Face Provider → Rule Engine → Threat Scoring → Notifications — even though these run as independently scalable services; see [`docs/03-architecture.md`](./docs/03-architecture.md) for the full component and event-flow diagrams.

---

## 📚 Project Documentation Index

All system documentation, architecture decision records, and specification manuals are maintained in the [`docs/`](./docs) folder:

### Core Documentation
1. [00 Project Charter](./docs/00-project-charter.md) — Vision, design principles, tech stack, security posture, and success criteria.
2. [01 Product Requirements (PRD)](./docs/01-prd.md) — Feature specifications, user stories, non-functional requirements, hardware tiers.
3. [02 Software Requirements (SRS)](./docs/02-srs.md) — Functional/non-functional requirements, interface requirements, and system constraints.
4. [03 System Architecture](./docs/03-architecture.md) — Technical stack, event bus, component and event-flow diagrams, storage design.
5. [04 AI Pipeline & Behavior Design](./docs/04-ai-design.md) — Threat scoring, loitering detection, rule engine evaluation, face provider abstraction, AI evaluation criteria.
6. [05 Data Model Specification](./docs/05-data-model.md) — Postgres schema, pgvector embeddings, users/audit log, partitioning, and retention.
7. [06 API & Messaging Specification](./docs/06-api-spec.md) — REST endpoints, WebSockets, and MQTT topic schemes.
8. [07 Security & Privacy Specification](./docs/07-security.md) — JWT/RS256 auth, Argon2id, secrets management, audit logging, RBAC/MFA roadmap.
9. [08 Deployment & Infrastructure](./docs/08-deployment.md) — Docker Compose setups, TLS via Traefik, secrets, hardware-profile overrides.
10. [09 Testing Strategy](./docs/09-testing.md) — Pyramid testing, AI evaluation, performance and security testing, hardware validation.
11. [10 Product Roadmap](./docs/10-roadmap.md) — Milestone breakdown from Foundation (M0) to Platform (M4).

### Architecture Decision Records (ADRs)
Tracked as a Milestone 0 deliverable in the roadmap — not yet authored. Once written, they'll live at:
- ADR-001: Frigate as NVR Core
- ADR-002: Event-Driven Architecture via MQTT & PostgreSQL
- ADR-003: Face Recognition Provider Abstraction
- ADR-004: PostgreSQL + pgvector vs TimescaleDB
- ADR-005: Hardware Profiles & Graceful Feature Degradation
- ADR-006: go2rtc / WebRTC for Low-Latency Streaming
- ADR-007: Redis Responsibilities & Boundaries
- ADR-008: Local-First Philosophy & Optional Outbound Services

---

## ⚡ Tech Stack Summary

- **Frontend**: Next.js, TypeScript, Tailwind CSS / Vanilla CSS
- **Backend API**: NestJS, TypeScript, BullMQ
- **AI Services**: Python 3.11+, FastAPI, OpenCV, PyTorch / InsightFace
- **Database**: PostgreSQL 16+ with `pgvector` extension
- **Cache / Job Queue**: Redis — caching, BullMQ, WebSocket fan-out, and rate limiting only; **never** the system event bus
- **Event Bus / Video Stream**: MQTT (Mosquitto), go2rtc (integrated with Frigate)
- **Deployment**: Docker Compose, Traefik (TLS termination), Docker Secrets

---

## 🚀 Quick Start (Development)

Detailed instructions are available in [`docs/08-deployment.md`](./docs/08-deployment.md).

```bash
# Clone the repository
git clone https://github.com/savg92/sentinel-ai.git
cd sentinel-ai

# Generate required secrets (DB password, JWT keys, etc.) — required before first boot
./scripts/generate-secrets.sh

# Start infrastructure services (Postgres, Redis, MQTT, Frigate) using the
# Development hardware-profile override — uses the Mock face provider so no
# ML dependencies or GPU are needed locally
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d
```

---

## 📄 License

Open-source under the [MIT License](LICENSE).
