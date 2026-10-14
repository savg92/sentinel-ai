# 03 - System Architecture Specification

## 1. High-Level Architectural Pattern

Sentinel AI adopts an **Event-Driven, Layered Architecture** coupled with a local-first service stack. Frigate owns all raw video processing; Sentinel AI is a pure consumer of Frigate's events and streams, adding a durable event store and a sequential intelligence pipeline on top.

Two complementary views are provided below: a **static component view** (what runs, and how components are wired) and a **dynamic event-flow view** (the order a single detection event travels through the pipeline). Both must be read together — the component view shows the Behavior, Face, Rule Engine, Notification, and Analytics services as parallel consumers of the durable event store because they are independently deployable and independently scalable; the flow view shows that a *given* person-detection event still passes through Behavior → Face → Rule Engine → Threat Scoring, in that order, before a notification is ever sent.

### 1.1 Component / Container View

```mermaid
flowchart TD
    CAM["RTSP / ONVIF / USB / Mobile Cameras"] -->|RTSP| FRIGATE["Frigate NVR<br/>(Detection, Recording, go2rtc)"]
    FRIGATE -->|"MQTT: frigate/events, frigate/stats"| MQTT["MQTT Broker<br/>(system event bus)"]

    subgraph SENTINEL["Sentinel AI Local Ecosystem"]
        MQTT --> INGEST["Event Ingest Engine<br/>(NestJS)"]
        INGEST -->|"durable events: synchronous write"| PG[("PostgreSQL<br/>+ pgvector<br/>partitioned tables")]
        INGEST -->|"ephemeral events: pass-through"| HOS["Health & Observability Service"]
        PG -->|async job enqueue| REDIS["Redis + BullMQ<br/>(cache, queues, WS fan-out, rate limiting — NOT the event bus)"]

        REDIS --> BEHAVIOR["Behavior Service<br/>(Python / FastAPI)"]
        REDIS --> FACE["Face Provider<br/>(pluggable: Frigate-native, InsightFace, ArcFace)"]
        REDIS --> RULES["Rule Engine<br/>(NestJS)"]
        REDIS --> NOTIFY["Notification Engine<br/>(BullMQ worker)"]
        REDIS --> ANALYTICS["Analytics Service"]

        BEHAVIOR -.->|threat inputs| RULES
        FACE -.->|identity match| RULES
        RULES -->|threat score + rule matches| NOTIFY

        HOS --> API
        ANALYTICS --> API
        BEHAVIOR --> API["NestJS API Server<br/>(REST + WebSocket)"]
        FACE --> API
        RULES --> API
        NOTIFY --> API
        PG -.->|storage estimation, retention jobs| STORE["Storage & Retention Service"]
        STORE --> API

        API -->|REST + WebSocket| WEB["Next.js Dashboard"]
    end

    FRIGATE -.->|"WebRTC / MJPEG via go2rtc"| WEB
```

### 1.2 Event Flow View (single detection event)

```mermaid
sequenceDiagram
    participant Cam as Camera
    participant Frig as Frigate
    participant MQTT as MQTT Broker
    participant Ing as Event Ingest
    participant PG as PostgreSQL
    participant Beh as Behavior Service
    participant Face as Face Provider
    participant Rule as Rule Engine
    participant Notif as Notification Engine
    participant UI as Dashboard

    Cam->>Frig: RTSP stream
    Frig->>MQTT: publish detection event
    MQTT->>Ing: frigate/events
    Ing->>PG: persist durable event (before any downstream dispatch)
    Ing->>Beh: enqueue behavior analysis job
    Beh->>Beh: loitering / standing / repeated-crossing check
    Beh->>Face: pass person crop for identity match
    Face->>Face: embed + pgvector match
    Face->>Rule: identity result
    Rule->>Rule: evaluate zone/time/object rules + compute threat score
    alt threat score above threshold
        Rule->>Notif: dispatch notification job
        Notif->>Notif: rate-limit check, send via channel
    end
    Rule->>PG: persist RuleMatchedEvent (durable)
    Rule->>UI: push update via WebSocket (Redis fan-out)
```

### 1.3 Deployment / Hardware Profile View

```mermaid
flowchart LR
    subgraph DEV["Development<br/>(laptop/desktop, 1 cam)"]
        D1["Core Ingest + Live View + Mock AI"]
    end
    subgraph BUDGET["Budget<br/>(Raspberry Pi 5, 1-2 cams)"]
        B1["Frigate Ingest + Basic Standing Detection + Storage Estimation"]
    end
    subgraph REC["Recommended<br/>(Intel N100, 4-8 cams)"]
        R1["Full Rule Engine + Behavior Analytics + Notifications + Basic Face Recognition"]
    end
    subgraph PERF["Performance<br/>(i5/i7 + GPU/TPU, 8+ cams)"]
        P1["Full Behavioral Analytics + InsightFace + Multi-zone Tracking"]
    end
    DEV --> BUDGET --> REC --> PERF
```

The Hardware Profile Detection component (part of Health & Observability) determines, at startup, which of the above tiers is active and feature-flags the rest of the system accordingly — no manual configuration is required to get a working deployment on a given tier.

### 1.4 Tenant-aware view (Milestone 4 — enforced, except broker MQTT ACLs which remain proposed)

Enforced in code (see ADR-009) for REST guards, RLS, and WS rooms; broker-side MQTT ACLs remain a proposed follow-up. Isolation boundary: Org → Site → services — one shared deployment where every request, job, and fan-out carries the owning site's scope:

```mermaid
flowchart TD
    ORG["Org"] --> SITE["Site (tenant root)"]
    SITE --> API["REST guards (X-Site-ID + membership + capability)"]
    API --> RLS[("Postgres RLS backstop")]
    API --> WS["Redis WS rooms (site:{id})"]
    API --> MQTT["MQTT ACLs (per-site topics)"]
```

Enforcement-point list (in check order; checks run before event fan-out): REST guards → RLS → Redis WS rooms → MQTT ACLs. A request that fails the REST guard never reaches fan-out; RLS guarantees a missed guard cannot leak rows; WS rooms and MQTT ACLs scope delivery to the owning site only.

---

## 2. Core Subsystems & Component Responsibilities

### 2.1 Video Ingestion & Processing (Frigate Core)
- **RTSP & Motion Decoding**: Managed exclusively by Frigate.
- **go2rtc Integration**: Streams raw WebRTC feeds directly to the Next.js frontend player, with MJPEG as the negotiated fallback.
- **Object Detection**: Coral TPU / OpenVINO / CPU object tracking publishing to MQTT (`frigate/events`).
- Recording, snapshot capture, and camera/stream lifecycle remain entirely Frigate's responsibility; Sentinel AI never duplicates this.

### 2.2 Ingestion & Event Storage (NestJS + PostgreSQL)
- **Event Ingest Engine**: Listens to MQTT messages, validates payload schemas, and classifies each message as **durable** (person detected, rule matched, notification sent, face recognized, recording bookmarked) or **ephemeral** (camera heartbeat, CPU/memory stats).
- Durable events are persisted to PostgreSQL **before** any downstream job is enqueued. Ephemeral events are passed directly to the Health & Observability service without durable persistence, since they are high-frequency and disposable.
- **Durable Event Store**: PostgreSQL database equipped with `pgvector` for embedding storage and partitioned tables for high-throughput event logging.

### 2.3 Behavior Service (Python / FastAPI)
- Runs as an independent container:
  - **Standing & Loitering Analytics**: Tracks temporal/spatial bounds of `person` objects across consecutive detection frames.
  - **Repeated Crossing Detection**: Flags repeated zone boundary crossings within a configurable window.
- Passes behavior findings downstream to the Face Provider and Rule Engine as part of the same logical event-processing chain — it does not compute the final threat score itself.

### 2.4 Face Provider Service (Pluggable AI)
- Implements the `IFaceProvider` interface (REST/gRPC) so the backend and Rule Engine never depend on a specific implementation.
- **Default**: Frigate-native face detection/recognition.
- **Alternative**: Python-based InsightFace, computing 512-dimensional ArcFace embeddings, matched against enrolled profiles via `pgvector` HNSW index (Cosine/Euclidean distance).
- Maintains per-identity visitor history (first seen, last seen, visit count) from recognized-face durable events.

### 2.5 Rule Engine (NestJS)
- Evaluates user-defined rules (object type + zone + time window + conditions) against the combined output of the Behavior Service and Face Provider for a given event.
- Computes the final normalized Threat Score (0–100) using object risk, time-of-day, zone priority, and identity factors — this happens **after** behavior and identity are known, not in parallel with them.
- Rule and zone definitions are database-backed configuration, never hardcoded, so changes take effect without a redeploy.
- Emits `RuleMatchedEvent` and, when the threat score crosses a threshold, triggers the Notification Engine.

### 2.6 Notification Engine (BullMQ Worker)
- Delivers alerts via Telegram, email (SMTP), and push notification channels, each implemented as an independently-failing plugin.
- Applies per-camera/per-zone rate limiting to prevent alert fatigue.
- A failure in this service never blocks recording, detection, or rule evaluation — it is a pure downstream consumer.

### 2.7 Analytics Service
- Consumes the durable event stream to produce aggregate/historical views (e.g. event volume trends, zone activity heatmaps) surfaced on the dashboard, separate from the real-time Rule Engine path.

### 2.8 Storage & Retention Service
- Computes storage estimates per camera from resolution, bitrate, frame rate, and configured retention period.
- Runs scheduled retention jobs that prune event history and snapshots past their configured age, and manages table partitioning strategy for the event store.

### 2.9 Health & Observability Service
- Aggregates camera online/offline status, host CPU/memory/disk, and AI subsystem status from ephemeral events and periodic self-checks.
- Owns Hardware Profile Detection: identifies the active tier at startup and exposes the resulting feature flags to the rest of the system.
- Optionally exports Prometheus-compatible metrics when the optional monitoring stack (Prometheus + Grafana, Uptime Kuma) is enabled.

### 2.12 Frontend Layer (Next.js Dashboard)
- Responsive web app built with Next.js, TypeScript, and Tailwind CSS.
- **TanStack Query Integration (2026 Q4)**: Centralized data layer using React Query v5:
  - `lib/query-client.ts` provides a shared QueryClient with app-wide defaults (staleTime=15s, gcTime=5m, retry=1)
  - `lib/queries/` directory contains domain-specific query hooks (cameras, events, zones, rules, faces, sites, users, notifications, analytics, audit)
  - `api-client.ts` wraps the low-level `api()` utility with typed error handling and list fetch helpers
  - `query-keys.ts` provides a stable key factory to centralize query key management
  - `components/QueryProvider.tsx` shares a QueryClient across the React tree
  - Migrated all REST endpoints to query hooks with automatic caching, background refetching, loading/error states, and optimistic updates
  - The `WebRTCPlayer` uses `useMjpegToken` for short-lived stream tokens
- Event Timeline component renders real-time updates from WebSocket events; filterable by date, camera, threat score, identity, and zone; storage and health widgets driven by the Observability service.
- Interactive UI patterns:
  - CRUD interfaces with undo (mutation optimistic updates)
  - Debounced search/filter with query parameters
  - Conditional rendering based on query state (loading, error, data)
  - Local-only state (zones, zones, forms) where no durable persistence is required
- Localization (enforced, see ADR-011): renders per-locale EN/ES/DE strings from `12-localization.md` §3–§4 conventions; locale state lives in the dashboard, and the API stays locale-neutral.
- Low-latency live video via native WebRTC component connected to go2rtc, with MJPEG fallback.
- Interactive polygonal map editor for defining camera zones.

---

## 3. Communication Protocols

| Communication Path | Protocol | Format | Description |
| :--- | :--- | :--- | :--- |
| Frigate → Sentinel Ingest | MQTT | JSON | Real-time object detection and stats events |
| Sentinel → MQTT (outbound) | MQTT | JSON | Sentinel-originated durable events (rule matches, notifications sent) published back for local consumers (e.g. future Home Assistant integration) |
| Ingest → PostgreSQL | TCP / SQL | Native SQL | Synchronous durable-event persistence |
| Ingest → BullMQ Worker | Redis Protocol | Binary | Background job dispatching (not durable storage) |
| Behavior/Rule Engine → Face Provider | HTTP / REST or gRPC | JSON / Protobuf | `IFaceProvider` embedding & match requests |
| NestJS → Python AI Services | HTTP / REST | JSON | Behavior analysis and face vector generation |
| NestJS → Next.js | WebSockets / HTTP | JSON / WS | Real-time dashboard updates & REST query endpoints |
| go2rtc → Next.js | WebSockets / WebRTC | SDP / RTP | Ultra-low latency camera live feeds (MJPEG fallback over HTTP) |

---

## 4. Design Notes & Traceability

- Sequencing of Behavior → Face → Rule Engine → Threat Scoring → Notifications follows the AI Pipeline defined in `blueprint.md`; it is implemented as a chain of BullMQ jobs rather than a single monolithic process, preserving independent scalability while keeping event ordering deterministic per event.
- Correlation: HTTP responses carry `X-Request-Id` (honoring an incoming header, else generated); pipeline jobs carry it as `requestId`, stamped onto ai-service calls, MQTT frames, and WS emits so one incident is traceable across browser, API, queue, AI, bus, and socket.
- Redis's role is strictly cache, job queue, WebSocket fan-out, and rate limiting, per `blueprint.md` §"Redis Responsibilities" — it must never be relied upon as a durable event store or system-of-record.
- All subsystems in §2 map directly to functional requirements in `02-srs.md` (EIS, RES, TAS, FRS, NFS, STORE, API, HOS) for traceability.
- Tenant-aware enforcement points (proposed, §1.4: REST guards → RLS → WS rooms → MQTT ACLs) follow ADR-009; each enforcement-point is checked before event fan-out.
