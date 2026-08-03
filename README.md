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
    ┌─────────────┼──────────────┬───────────────┐
    ▼             ▼              ▼               ▼
Behavior      Face Provider  Notification    Analytics
Service       (Pluggable)     Service         Service
    │             │              │               │
    └─────────────┴──────┬───────┴───────────────┘
                         ▼
                   Backend API (NestJS)
                         │
                REST + WebSockets
                         │
                         ▼
                  Frontend (Next.js)
```

---

## 📚 Project Documentation Index

All system documentation, architecture decision records, and specification manuals are maintained in the [`docs/`](./docs) folder:

### Core Documentation
1. [00 Project Charter](./docs/00-project-charter.md) — Vision, non-goals, and success criteria.
2. [01 Product Requirements (PRD)](./docs/01-prd.md) — Feature specifications, user stories, hardware tiers.
3. [02 Software Requirements (SRS)](./docs/02-srs.md) — System requirements, constraints, and functional specs.
4. [03 System Architecture](./docs/03-architecture.md) — Technical stack, event bus, storage design.
5. [04 AI Pipeline & Behavior Design](./docs/04-ai-design.md) — Threat scoring, loitering detection, face provider abstraction.
6. [05 Data Model Specification](./docs/05-data-model.md) — Postgres schema, pgvector embeddings, partitioning, and retention.
7. [06 API & Messaging Specification](./docs/06-api-spec.md) — REST endpoints, WebSockets, and MQTT topic schemes.
8. [07 Security & Privacy Specification](./docs/07-security.md) — JWT auth, Argon2id, local isolation guidelines.
9. [08 Deployment & Infrastructure](./docs/08-deployment.md) — Docker Compose setups, Traefik configuration, reverse proxy.
10. [09 Testing Strategy](./docs/09-testing.md) — Pyramid testing, AI evaluation, hardware validation.
11. [10 Product Roadmap](./docs/10-roadmap.md) — Milestone breakdown from Foundation (M0) to Platform (M4).

### Architecture Decision Records (ADRs)
- [ADR-001: Frigate as NVR Core](./docs/adr/ADR-001-frigate.md)
- [ADR-002: Event-Driven Architecture via MQTT & PostgreSQL](./docs/adr/ADR-002-event-driven.md)
- [ADR-003: Face Recognition Provider Abstraction](./docs/adr/ADR-003-face-provider.md)
- [ADR-004: PostgreSQL + pgvector vs TimescaleDB](./docs/adr/ADR-004-storage.md)
- [ADR-005: Hardware Profiles & Graceful Feature Degradation](./docs/adr/ADR-005-hardware-profiles.md)
- [ADR-006: go2rtc / WebRTC for Low-Latency Streaming](./docs/adr/ADR-006-live-streaming.md)
- [ADR-007: Redis Responsibilities & Boundaries](./docs/adr/ADR-007-redis-responsibilities.md)
- [ADR-008: Local-First Philosophy & Optional Outbound Services](./docs/adr/ADR-008-local-first.md)

---

## ⚡ Tech Stack Summary

- **Frontend**: Next.js, TypeScript, Tailwind CSS / Vanilla CSS
- **Backend API**: NestJS, TypeScript, BullMQ
- **AI Services**: Python 3.11+, FastAPI, OpenCV, PyTorch / InsightFace
- **Database**: PostgreSQL 16+ with `pgvector` extension
- **Cache / Job Queue**: Redis
- **Event Bus / Video Stream**: MQTT (Mosquitto), go2rtc (integrated with Frigate)
- **Deployment**: Docker Compose, Traefik

---

## 🚀 Quick Start (Development)

Detailed instructions are available in [`docs/08-deployment.md`](./docs/08-deployment.md).

```bash
# Clone the repository
git clone https://github.com/your-org/sentinel-ai.git
cd sentinel-ai

# Start infrastructure services (Postgres, Redis, MQTT, Frigate mock)
docker-compose -f docker-compose.dev.yml up -d
```

---

## 📄 License

Open-source under the [MIT License](LICENSE).
