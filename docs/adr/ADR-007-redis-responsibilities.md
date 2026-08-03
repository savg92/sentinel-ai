# ADR-007: Redis Responsibilities & System Boundaries

- **Status**: Accepted
- **Date**: 2026-08-02
- **Deciders**: Solo Developer / Project Maintainer (per `00-project-charter.md` §10)

---

## 1. Context and Problem Statement

Redis is often misused as a general primary database or message bus. Clear boundaries must be established so Redis is applied strictly where its in-memory performance excels, and so that durability and event-bus responsibilities — which belong to PostgreSQL and MQTT respectively — never quietly drift onto Redis over time.

---

## 2. Considered Options

This ADR is scoped to defining Redis's boundaries specifically; the event-bus and durability questions were already decided in ADR-002, which this document defers to rather than re-litigating:
- **Redis as the system event bus** — rejected in ADR-002 (Redis Streams was Option C there, rejected in favor of MQTT, which is what Frigate natively speaks).
- **Redis as primary durable storage** — rejected in ADR-002 for the same reason: it would create a second, competing source of truth alongside PostgreSQL.
- **No cache/queue layer at all** (fully synchronous processing) — rejected here as impractical: without a queue, the Event Ingest Engine would need to block on facial embedding lookups and notification delivery inline, directly threatening the `< 200ms` MQTT-to-threat-score budget (NFR-PERF-01) that ADR-002's durable-write-then-enqueue pattern depends on.

---

## 3. Decision Outcome

**Chosen Strategy**: Explicitly define Redis's four permitted duties, with password authentication enabled (`08-deployment.md` §2) since Redis sits on the internal network handling job payloads and session-adjacent data even though it's never the system of record.

### Redis IS Used For
- **BullMQ Background Job Queues**: Offloading face embedding lookups, notification delivery, and storage/retention cleanup jobs.
- **WebSocket Fan-Out**: Relaying backend state updates (`event:new`, `threat:alert`, `face:recognition`, `notification:sent`, `health:update` — `06-api-spec.md` §2) to frontend clients across multiple application workers via Pub/Sub.
- **Caching**: Storing short-lived camera status and system metrics ahead of the Health & Observability service's periodic checks.
- **Rate Limiting**: Backing the NestJS Throttler guards for both general API limits and the stricter `/auth/login` limit (`07-security.md` §4).

### Redis IS NOT Used For
- System event bus — MQTT (Mosquitto) serves as the event bus (ADR-002).
- Primary durable data storage — PostgreSQL handles all durable storage (ADR-002, ADR-004).

---

## 4. Negatives / Accepted Risks

- **In-flight job loss on Redis restart is only partially mitigated**: AOF persistence is enabled (`redis-server --appendonly yes`) to reduce data loss on restart, but this is a mitigation, not a guarantee — AOF fsync policy trades some durability for write throughput. Because durable events are written to PostgreSQL *before* being enqueued (ADR-002), the underlying event is never lost even if its queued job is; however, **no reconciliation mechanism currently exists to detect a durable event whose downstream job (behavior analysis, face match, notification) never actually ran** because its BullMQ entry was lost. This is an open gap, not a solved problem, and should be addressed (e.g. a periodic "unprocessed durable event" sweep) before this is considered fully hardened.
- **Redis is a single point of coordination for real-time UX**: if Redis is down, WebSocket fan-out and rate limiting degrade, even though core recording/detection/rule evaluation (which don't depend on Redis per NFR-REL-01) continue unaffected. This is an intentional trade-off — Redis's scope is deliberately limited to things that can degrade without compromising security function — but it does mean the dashboard can go stale during a Redis outage even while the system is still protecting the property.

---

## 5. Consequences

- Any future proposal to route new categories of work through Redis, or to expand its role beyond the four duties above, should be treated as reopening this ADR rather than a routine implementation decision — matching the same governance stance taken in ADR-002 for Redis's boundary from the other direction (never the event bus).
- The unprocessed-durable-event reconciliation gap identified in §4 should be tracked as a follow-up item; until addressed, silent job loss on Redis restart remains a theoretical (if AOF-mitigated) risk.

---

## 6. Traceability

This decision refines the Redis boundary already established in ADR-002 and ADR-004, is implemented via the Redis service configuration in `08-deployment.md` §2, and backs the WebSocket and rate-limiting behavior specified in `06-api-spec.md` §2 and `07-security.md` §4.
