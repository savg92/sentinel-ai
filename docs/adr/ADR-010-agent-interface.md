# ADR-010: Agent Interface — Spec a `sentinel` CLI plus a stdio MCP Tool Mirror

- **Status**: Accepted
- **Date**: 2026-09-11
- **Deciders**: Solo Developer / Project Maintainer (per `00-project-charter.md` §10)

---

## 1. Context and Problem Statement

Sentinel AI today has no machine-operable surface beyond the REST/WebSocket/MQTT contracts in `06-api-spec.md` §§1–3: there is no CLI binary and zero CLI/MCP mentions anywhere in the repo. Two consumers need one:

- **Human operators** need an operable command line for day-2 work (checking health, estimating storage, querying audit, managing cameras/zones/rules/channels/faces) without hand-crafting `curl` against JWT-authenticated endpoints.
- **Agents** (coding assistants, automation runtimes) need a machine-readable tool interface with stable names, typed inputs, and JSON output — at decision time the REST contracts existed on paper with no implementation to build against; the `cli/` stdio server now serves exactly that role.

The constraint is the same one that shaped ADR-009: at decision time the repo was docs-only, so the surfaces were specified M4-proposed until enforcement. That enforcement has since landed as `cli/` (operator binary plus stdio MCP mirror) against the live `/api/v1` contracts.

Terminology guard for this ADR and all follow-up docs: a user security role is an RBAC role (`Owner` / `Site-Admin` / `Operator` / `Viewer`, per `07-security.md` §2.4).
A face-identity label is an identity tier (`family` / `friend` / `service` / `unknown`, per `05-data-model.md` §3.4): it tunes threat scoring and is never a login role.

---

## 2. Considered Options

- **A. Spec a `sentinel` CLI (`--format` default `json`) plus a stdio MCP tool mirror — chosen.** One command surface for humans, one tool surface for agents, both mapped to the same `06-api-spec.md` contracts. Humans get an operable binary with `--format <json|table>` defaulting to `json` so output stays machine-readable unless a table is asked for; agents get MCP tools over stdio with snake_case names (`sentinel_<group>_<op>`). Single contract-mapping table covers both, so spec drift has one place to be caught.
- **B. MCP-only — rejected.** Rejected: agents would get their tool interface, but human operators would lose an operable surface and fall back to hand-rolled `curl` against the REST endpoints. Day-2 ops (health checks, storage estimates, audit queries) deserve a first-class binary, not shell one-liners.
- **C. CLI-only without MCP — rejected.** Rejected: symmetric to B — operators would be served, but agents would get no tool interface and would have to shell out to the CLI and parse stdout, losing typed inputs, structured errors (`site_forbidden`), and the confirm-gate semantics a tool schema can enforce.
- **D. HTTP MCP transport now — rejected / deferred.** Rejected for now: stdio is the agent-local standard (the model host spawns the server as a subprocess — no ports, no TLS, no extra auth layer), and Sentinel AI is local-first, so the agent and the server are on the same machine. An HTTP/SSE transport is a future follow-up for remote-agent topologies, not part of this decision.
- **E. Implement code at decision time — rejected (later executed).** Rejected then because no live API existed to build or test against; spec-first gave the future implementer exact names with zero judgment calls. Executed since as `cli/` with no contract changes required.

---

## 3. Decision Outcome

**Chosen strategy**: spec both surfaces (option A), then enforce — executed as `cli/` with no contract changes. The "M4-proposed, no code" phrasing in §§1–2 records the decision-time state.

- **Binary**: `sentinel`. Global flags `--site <site-id>` (maps `X-Site-ID` / the `site:{id}` claim), `--format <json|table>` default `json`, `--token` overriding the `SENTINEL_TOKEN` env var that holds a JWT access token per `07-security.md` §2.2.
- **MCP transport**: stdio only. Every tool takes a required `site_id`, returns `site_forbidden` structs on cross-scope calls, and every write tool takes a required `confirm: true`. HTTP transport is explicitly deferred per §2 option D.
- **Management commands enforce RBAC**: management commands for cameras, zones, rules, channels, and face profiles enforce the `07-security.md` §2.4 RBAC roles.
Scope per role: `Owner` has full cross-site control; `Site-Admin` has full control within assigned sites; `Operator` has monitor-plus-acknowledge; `Viewer` is read-only.
An RBAC role governs login capabilities and is never a face-identity tier.
- **Destructive operations require confirmation**: CLI destructive commands require `--confirm` (without it, print the planned action and exit 2); MCP write tools require `confirm: true`.
- Full command/tool specification lives in `11-agent-interface.md` §§1–6; this ADR records only the decision and its rationale.

---

## 4. Negatives / Accepted Risks

- **Spec drift risk (contained)**: the CLI flags, MCP tool names, and contract rows were written against the REST contracts; if the REST surface changes, §§2–6 of `11-agent-interface.md` must be revised in lockstep with `cli/`. Guarded by the §6 contract-mapping table (every command/tool row names its endpoint).
- **No executable artifact at decision time (resolved)**: agents can now call these tools — `cli/` ships the binary and the stdio server against the live API.

---

## 5. Consequences

- **Reopening rule**: adding an HTTP/SSE MCP transport, or beginning implementation of either surface, reopens this ADR rather than proceeding as a routine task — transport choice and spec-vs-code status are architectural, not editorial.
- **Forward pointers**: conventions and exit codes in `11-agent-interface.md` §1; events commands in §2; management commands with the RBAC mapping in §3; ops commands in §4; the stdio MCP tool surface in §5; the contract-mapping table plus the non-interactive auth model in §6.
- The `10-roadmap.md` M4 public-API line ("Plugin extension SDK and public REST/gRPC API") gains pure-insertion sub-bullets citing this ADR and `11-agent-interface.md`; no current-milestone requirement is altered.

---

## 6. Traceability

- Charter: `00-project-charter.md` §5 (RBAC targeted M4) and §7 (M4 platform row).
- API contracts spec'd against: `06-api-spec.md` §§1–4 (REST endpoints, WebSocket rooms in §2, MQTT ACLs in §3).
- Auth model: `07-security.md` §2.2 (JWT access token, `HttpOnly` refresh cookie excluded for CLI/MCP as browser-only) and §2.4 (RBAC roles `Owner` / `Site-Admin` / `Operator` / `Viewer` as the enforcement basis).
- Face-identity tier reference: `05-data-model.md` §3.4 (identity tier/role, never conflated with RBAC roles).
- Roadmap: `10-roadmap.md` M4 ("Plugin extension SDK and public REST/gRPC API" line).
- Spec: `11-agent-interface.md` §§1–6 (proposed).
