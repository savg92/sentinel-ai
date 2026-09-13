# ADR-009: Shared-Schema Multitenancy with site_id + Row-Level Security

- **Status**: Accepted
- **Date**: 2026-09-11
- **Deciders**: Solo Developer / Project Maintainer (per `00-project-charter.md` §10)

---

## 1. Context and Problem Statement

Sentinel AI today runs a single-admin model (`07-security.md` §2.3): every authenticated user has full access, and `users.role` exists in the schema but is not enforced. The charter (`00-project-charter.md` §5/§7) targets multi-user RBAC and multi-site management for Milestone 4, and the data model (`05-data-model.md` §5) reserves the extension path — a nullable `site_id` plus an addable `permissions` table — without restructuring existing tables.

Milestone 4 needs: multiple users with distinct capabilities, multiple sites (e.g. home + remote property) under one deployment, and view-area scoping so an Operator sees only assigned Site × Camera-Zone × Data-class slices. The constraint is solo-developer ops on local-first infrastructure: one database, one Compose stack, no per-tenant migration or backup sprawl, and everything new explicitly marked M4-proposed until enforced.

Terminology guard for this ADR and all follow-up docs: a user security role is an RBAC role (`Owner` / `Site-Admin` / `Operator` / `Viewer`).
A face-identity label is an identity tier (`family` / `friend` / `service` / `unknown`, per `05-data-model.md` §3.4): it tunes threat scoring and is never a login role.

---

## 2. Considered Options

- **A. Shared schema + `site_id` + Row-Level Security — chosen.** One database, tenant scope carried by `site_id` columns with Postgres Row-Level Security policies as the backstop and API guards as the primary enforcement. Least ops for a solo local-first developer: one migration chain, one backup, no per-tenant connection sprawl. Directly extends the reserved path in `05-data-model.md` §5.
- **B. Schema-per-site — rejected.** Rejected: migration × N sites, backup/restore × N, per-site search_path management, overkill before any scale evidence. Would complicate the partitioned `events` design and the retention jobs in `05-data-model.md` §4.
- **C. Separate DB per tenant — rejected.** Rejected: same migration/backup multiplication as B plus connection-pool sprawl and cross-site analytics friction, unacceptable for a single-node local-first deployment.
- TimescaleDB / dedicated-vector-store revisit pointer from ADR-004 stays untouched by this decision; storage-engine choice is orthogonal to tenant isolation.

---

## 3. Decision Outcome

**Chosen strategy**: shared schema with `site_id` tenant scope plus Row-Level Security, all Milestone 4 — proposed, not yet enforced.

- **Tenant hierarchy**: Org → Site → Camera/Zone. `sites(id, org, name)` is the tenant root; cameras belong to one site; zones belong to one camera (hence one site); events/rules/notifications inherit site via camera; `memberships(user_id, site_id, rbac_role)` grants per-site access; `permissions(role, capability)` sketches the capability join anticipated by `05-data-model.md` §5.
- **RBAC roles (4)**: `Owner` (full cross-site control incl. users, secrets, audit), `Site-Admin` (full control within assigned sites incl. cameras/zones/rules/channels/faces), `Operator` (monitor + acknowledge assigned sites/cameras, no user/secrets management), `Viewer` (read-only on assigned view areas, no snapshot export).
- **View-area model (3 axes)**: Site × Camera-Zone × Data-class (video/metadata/identities/audit). A grant is the intersection of one site, a camera-zone set, and a data-class set; server-side enforcement applies on every read path.
- **Server-side enforcement principle**: primary enforcement in API guards (tenant context + membership + capability checks before any fan-out), with Postgres Row-Level Security (`current_setting('app.site_id')` policies) as the backstop so a missed guard cannot leak rows.
- Everything in this ADR is M4-proposed: no migration, policy, or guard ships until the Milestone 4 deltas in `05-data-model.md` §6, `07-security.md` §§2.4–2.5, and `06-api-spec.md` §§1.0/1.8 land.

---

## 4. Negatives / Accepted Risks

- **RLS policy authoring burden**: every tenant-bearing table needs a correct policy plus tests; a missing or permissive policy silently widens scope. Mitigated by keeping API guards primary and treating RLS as defense-in-depth, with per-table policy review in the `05-data-model.md` §6 proposal.
- **Noisy-neighbor resources are shared**: CPU (behavior analysis, face match), Postgres partitions, and Redis queues are not per-tenant isolated; one busy site can slow another. Acceptable for single-node local-first scope; per-tenant quotas/billing are explicitly out of scope.
- **`site_id` backfill needed at adoption**: existing single-site rows predate tenancy and must be assigned to a default site during the M4 migration, with cameras/zones/events/rules/audit covered. The backfill is a docs-level plan in `05-data-model.md` §6, not an applied migration.

---

## 5. Consequences

- Execution note: this decision is fully enforced — migration `004_multitenancy`, global `TenantGuard`, per-module site-scoping, `site:{id}` WS rooms, and namespaced MQTT topics with broker ACLs. The "proposed, not yet enforced" markers in §§1–3 above record the decision-time state.
- Switching to schema-per-site later reopens this ADR; it is not a routine implementation choice.
- Primary enforcement lives in API guards with Row-Level Security as the backstop; WebSocket rooms (`site:{id}`) and MQTT ACLs follow the same tenant context rather than inventing parallel auth.
- Remote full-Sentinel fleets (two backends sharing one store) are an explicit non-goal; remote Frigate NVRs join via MQTT bridge into `frigate-remote/<node>/#` with per-node camera namespacing (see `08-deployment.md` §3.1).
- Forward pointers: schema sketch in `05-data-model.md` §6, role and view-area matrices in `07-security.md` §§2.4–2.5, tenant contracts in `06-api-spec.md` §§1.0/1.8, enforcement points in `03-architecture.md` §1.4, requirements in `02-srs.md` §3.9, stories in `01-prd.md` §5.6, roadmap trace in `00-project-charter.md` §§5/7 and `10-roadmap.md` M4.

---

## 6. Traceability

- Charter: `00-project-charter.md` §5 (RBAC targeted M4) and §7 (M4 multi-site/RBAC row).
- Requirements: `02-srs.md` §3.9 (FR-MT-01..04, proposed) and `01-prd.md` §5.6 (US-MT-01..04, M4).
- Architecture: `03-architecture.md` §1.4 (tenant-aware enforcement points, proposed).
- Data: `05-data-model.md` §5 (reserved `site_id`/`permissions` path) extended by §6 (multitenancy proposal).
- API: `06-api-spec.md` §1.0 (tenant context) and §1.8 (role × endpoint matrix).
- Security: `07-security.md` §§2.4–2.5 (RBAC roles + view areas) citing this ADR; §2.3 single-admin note retained as current state.
- Roadmap: `10-roadmap.md` M4 checklist expanded per this decision.
