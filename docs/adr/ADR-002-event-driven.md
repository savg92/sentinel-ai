# ADR-002: Event-Driven Architecture via MQTT & PostgreSQL Durable Store

- **Status**: Accepted
- **Date**: 2026-08-02
- **Deciders**: Solo Developer / Project Maintainer (per `00-project-charter.md` §10)

---

## 1. Context and Problem Statement

Real-time surveillance requires processing high-frequency detection messages without blocking background workers or losing events during network or service restarts. We must decide how detection events flow from ingestion to storage, analysis, and notifications — and, critically, which of those events actually warrant durable persistence versus lightweight pass-through.

---

## 2. Decision Drivers

- Real-time decoupling between event ingestion and computationally expensive analysis (AI, notifications).
- Guaranteed durability for events that matter (zero loss during worker crashes) — without paying that cost for events that don't.
- High performance for thousands of daily detection payloads, within the `< 200ms` MQTT-receipt-to-threat-score budget (`02-srs.md` NFR-PERF-01).

---

## 3. Considered Options

1. **Option A**: Kafka as the event bus/durability layer.
2. **Option B**: RabbitMQ for pub/sub with a separate durability mechanism.
3. **Option C**: Redis Streams as both transport and durable log.
4. **Option D**: MQTT (matching Frigate's native output) for transport, PostgreSQL as the durable store for events that require it, BullMQ (Redis-backed) for background job dispatch.

### Why Options A–C Were Rejected
- **Option A (Kafka)** was rejected as significant operational overkill for a self-hosted, single-node-to-small-cluster home security platform — it adds a JVM-based dependency and operational complexity disproportionate to the actual throughput (thousands, not millions, of events/day) and contradicts the Local-First goal of staying lightweight enough to run on a Raspberry Pi 5.
- **Option B (RabbitMQ)** was rejected because Frigate doesn't natively speak AMQP — adopting RabbitMQ would require a translation layer in front of Frigate's native MQTT output, adding a component purely to convert protocols rather than adding value.
- **Option C (Redis Streams as durability layer)** was rejected because it conflates the two roles the platform deliberately keeps separate: Redis is scoped to cache/queue/fan-out/rate-limiting (`03-architecture.md` §4, "Redis Responsibilities" in `blueprint.md`), while durable system-of-record storage belongs in PostgreSQL, which also already hosts `pgvector` and the partitioned event history. Using Redis Streams for durability would blur that boundary and create two competing sources of truth.
- **Option D was chosen** because it reuses Frigate's native transport (no translation layer), keeps Redis strictly in its queue/cache role, and puts durability where the rest of the schema already lives.

---

## 4. Decision Outcome

**Chosen Strategy**: **MQTT for real-time pub/sub transport, with durable events synchronously persisted to PostgreSQL before being enqueued to BullMQ for background processing. Ephemeral events skip durable persistence entirely.**

```mermaid
flowchart TD
    FRIGATE["Frigate"] -->|MQTT: frigate/events, frigate/stats| INGEST["Ingest Service"]
    INGEST -->|classify event| CHECK{Durable or Ephemeral?}
    CHECK -->|Durable: person detected,<br/>rule matched, notification sent,<br/>face recognized, bookmark| PG[("PostgreSQL<br/>synchronous write")]
    CHECK -->|Ephemeral: camera heartbeat,<br/>CPU/memory stats| HOS["Health & Observability<br/>(in-memory, no durable write)"]
    PG -->|async enqueue| BULLMQ["BullMQ Worker<br/>(Redis-backed)"]
```

### Key Rationale
1. **MQTT**: Light, standardized, and natively output by Frigate — no translation layer required (see rejection of Option B above).
2. **Durable/Ephemeral classification** (`02-srs.md` FR-EIS-02): not every MQTT message deserves a synchronous SQL write. Durable events — person detected, rule matched, notification sent, face recognized, recording bookmarked (the blueprint's named durable event list) — are persisted before any downstream dispatch. Ephemeral events — camera online/offline heartbeats, CPU/memory stats — are passed directly to the Health & Observability service without touching PostgreSQL, since they're high-frequency, disposable, and re-derivable from the next heartbeat if one is lost.
3. **Synchronous SQL Store for durable events only**: ensures a rule match or a person-detection event cannot be silently dropped between ingestion and downstream processing, at the cost of a write that must fit inside the overall `< 200ms` latency budget.
4. **BullMQ Queues** (Redis-backed): offload heavy tasks (facial embedding lookups, notification pushes) into background worker jobs without blocking the MQTT ingest loop. Redis here is strictly a queue/cache — it is never treated as the durable store or the event bus itself.

---

## 5. Negatives / Accepted Risks

- **MQTT has no built-in durability or replay**: if the Ingest Service is down when Frigate publishes, that message is lost unless Frigate's own MQTT persistence/QoS settings retain it. FR-EIS-04's exponential-backoff reconnection reduces the window of exposure but does not eliminate it.
- **Synchronous Postgres write is on the critical path**: every durable event's latency budget includes this write, which is why NFR-PERF-01's `< 200ms` target exists as a measured requirement rather than an aspiration — this decision makes that number something the implementation must actually hit, not a given.
- **Single Postgres dependency for durable events**: if PostgreSQL is unavailable, durable event ingestion stalls (by design — better to stall than silently drop a "person detected" event). Ephemeral events are unaffected, since they never depended on Postgres in the first place. Reliability testing (`09-testing.md` §2.6) explicitly validates recovery behavior around a Postgres restart.

---

## 6. Consequences

- The Event Ingest Engine must classify every incoming MQTT message before deciding its processing path — this classification logic (FR-EIS-02) is a direct product of this decision, not an afterthought.
- Sentinel-originated durable events are, in turn, published back onto MQTT under dedicated topics (`sentinel/events/rule_matched`, `sentinel/events/face_recognized`, `sentinel/events/notification_sent`, `sentinel/recordings/bookmarked` — `06-api-spec.md` §3), enabling future local-only consumers (e.g. Home Assistant) without those consumers needing direct database access.
- Redis's role is permanently constrained to cache/queue/fan-out/rate-limiting; any future proposal to use Redis as a durability layer should be treated as reopening this ADR, not a routine implementation choice.

---

## 7. Traceability

This decision underpins `02-srs.md` FR-EIS-01..04 and NFR-PERF-01, `03-architecture.md` §1.2 and §2.2, `05-data-model.md` (partitioned `events` table and the durable-event tables it depends on), and `06-api-spec.md` §3 (MQTT topic scheme).
