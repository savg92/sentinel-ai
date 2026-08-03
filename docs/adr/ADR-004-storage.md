# ADR-004: PostgreSQL + pgvector + Partitioning Selection

- **Status**: Accepted
- **Date**: 2026-08-02
- **Deciders**: Solo Developer / Project Maintainer (per `00-project-charter.md` §10)

---

## 1. Context and Problem Statement

Sentinel AI requires both relational data storage (cameras, zones, users, rules) and high-dimensional vector storage (512-d face embeddings), along with high-volume time-series detection event logging. We evaluated whether to introduce specialized databases like TimescaleDB or Milvus vs. unified PostgreSQL with `pgvector`.

---

## 2. Considered Options

1. **Option A**: PostgreSQL + `pgvector`, with plain declarative range partitioning.
2. **Option B**: TimescaleDB (a Postgres extension purpose-built for time-series data, with automatic partition/chunk management) + a separate vector store or `pgvector` on top.
3. **Option C**: PostgreSQL for relational data + a dedicated vector database (e.g. Milvus, Qdrant) for face embeddings.

### Why Options B and C Were Rejected — For Now
- **Option C (separate vector database)** was rejected because it splits the system-of-record across two engines for what is, at home-security scale, a modest embedding count. It would also complicate the single-engine backup story (see §5) and add an operational dependency disproportionate to the actual data volume this platform handles.
- **Option B (TimescaleDB)** was the closest alternative and is **not permanently rejected** — the blueprint itself frames this as "PostgreSQL + pgvector with partitioning instead of TimescaleDB (**initially**)," acknowledging that TimescaleDB's automatic chunk management solves a real operational problem this ADR's chosen approach does not (see Negatives below). TimescaleDB was deferred rather than adopted because it's one more moving part for a solo developer to operate for a benefit (automatic partitioning) that can be approximated with a scheduled job at current scale. This should be revisited if partition-management overhead becomes a genuine burden, particularly at Milestone 4 multi-site scale.

---

## 3. Decision Outcome

**Chosen Strategy**: **PostgreSQL 16+ using the `pgvector` extension and monthly declarative table partitioning.**

### Key Rationale
- **Simplicity**: Keeps data architecture single-engine (Postgres only), which simplifies Docker deployment and *in principle* local backups — though the actual backup/restore procedure is not yet defined (§5).
- **`pgvector` Performance**: HNSW indexing (cosine distance, per ADR-003's fixed 512-d embedding contract) is required to deliver the `< 50ms` vector search latency target for up to 10,000 enrolled faces specified in `02-srs.md` NFR-PERF-03 — this is the concrete, falsifiable requirement this decision is accountable to, not an approximate "tens of thousands" claim.
- **Monthly Partitioning**: High-volume event logs (`events` table) partition by `start_time` range, allowing instant dropping of old data partitions without table-wide fragmentation or a slow `DELETE`, feeding directly into the per-camera retention configured via `cameras.retention_days` (`05-data-model.md` §4, FR-STORE-03).

---

## 4. Negatives / Accepted Risks

- **Partition creation is not automatic.** Unlike TimescaleDB's chunk management, plain PostgreSQL declarative partitioning requires something — a scheduled job, or an extension like `pg_partman` — to actually create next month's `events_YYYY_MM` partition ahead of time. `05-data-model.md` shows the pattern but this ADR is the right place to state plainly: **an automated partition-creation mechanism is a required companion to this decision, not an optional nicety**, and its absence would silently break ingestion once the current partition's range is exhausted.
- **Vector index rebuild cost at scale**: HNSW indexes are not free to maintain as the embedding count grows; `pgvector` performance at 10,000 faces is validated (NFR-PERF-03), but this decision has not been load-tested at multi-site scale (Milestone 4), where the assumption may need revisiting.
- **Single-engine backup is not automatically single-*procedure* backup**: keeping everything in Postgres makes backups conceptually simpler than coordinating snapshots across two databases, but `09-testing.md` §2.7 already flags that no backup/restore procedure is yet defined in `08-deployment.md`. This ADR's "simplifying local backups" claim should be read as "this decision does not make backups harder," not as evidence the backup story is solved.

---

## 5. Consequences

- An automated partition-creation job (cron-triggered SQL, or adoption of `pg_partman`) must be implemented as part of the Storage & Retention Service (`03-architecture.md` §2.8) — this is now an explicit, named requirement rather than an implicit assumption.
- `08-deployment.md` needs a defined backup/restore procedure that covers the Postgres volume (including `pgvector` data) as a prerequisite for the backup-integrity security test flagged in `09-testing.md` §2.7.
- This decision is scoped to current single-site scale; if multi-site deployments (Milestone 4) push vector counts or event volume meaningfully higher, TimescaleDB (or a dedicated vector store) should be re-evaluated rather than assumed permanently out of scope.

---

## 6. Traceability

This decision implements `02-srs.md` NFR-PERF-03 and FR-STORE-02/03, underpins the schema in `05-data-model.md` §3 and §4, and depends on the 512-d cosine-comparable embedding contract established in ADR-003. It directly creates the open dependency flagged in `09-testing.md` §2.7 (backup integrity) and the automated-partitioning requirement now assigned to the Storage & Retention Service.
