# 11 - Agent Interface: CLI + MCP Tool Surface

> **Status**: Proposed (Milestone 4) — Status: Proposed (Milestone 4). Everything in this document is a specification for a future implementation (see ADR-010); no CLI binary or MCP server ships until Milestone 4.

## 1. Conventions (implemented: cli/)

The machine-operable surface of Sentinel AI is a single binary plus a Model Context Protocol tool mirror specified in §5. Both surfaces map to the REST contracts in `06-api-spec.md` and enforce the RBAC roles in `07-security.md` §2.4.

- **Binary**: `sentinel`. All commands are namespaced by resource group (`events`, `cameras`, `zones`, `rules`, `channels`, `faces`, plus ops commands in §4).
- **Global flags**:
  - `--site <site-id>` — tenant scope; maps to the `X-Site-ID` header (`06-api-spec.md` §1.0) and the `site:{id}` claim. Required on every command; cross-site access returns `site_forbidden`.
  - `--format <json|table>` — output shape, default `json`. `json` emits API payload keys verbatim for piping; `table` renders a human-readable summary to stdout.
  - `--token <jwt>` — overrides the `SENTINEL_TOKEN` env var, which holds a JWT access token per `07-security.md` §2.2 (15-minute RS256 token; the `HttpOnly` refresh-cookie flow is browser-only and excluded — see §6).
- **Exit codes**:

  | Code | Meaning | Trigger |
  |---|---|---|
  | 0 | success | command completed; JSON written to stdout |
  | 1 | runtime / API error | backend error, network failure, unknown resource id |
  | 2 | usage error | bad flags, missing required flag, `--confirm` missing on a destructive command (the planned action is printed, nothing is executed) |
  | 3 | forbidden | API returned `403 site_forbidden` (wrong site scope or RBAC role denied) |
  | 4 | rate-limited | API returned 429; stdout prints a retry hint (`retry after <seconds>`, per `07-security.md` §4) |

- **Destructive commands require `--confirm`**: every delete/remove/disable command takes `--confirm`. Without it, the command prints the planned action (resource, site, resulting API call) and exits 2 without executing anything.

Terminology guard for this document: a user security role is an RBAC role (`Owner` / `Site-Admin` / `Operator` / `Viewer`).
A face-identity label is an identity tier (`family` / `friend` / `service` / `unknown`, per `05-data-model.md` §3.4): it tunes threat scoring and is never a login role.

## 2. Events commands (implemented: cli/)

Events commands mirror `06-api-spec.md` §1.5 (`GET /events`, `GET /events/:id`, `POST /events/:id/bookmark`) and the face-review endpoints in §1.6. Output JSON field names are identical to the API payload keys (`threat_score_breakdown`, `faceProfileId`, etc.).

- `sentinel events list` — paginated event list (mirrors `GET /events`):
  - Filters: `--camera <id>` (maps `camera`), `--zone <id>` (maps `zone`), `--min-threat <0-100>` (maps `threatScoreMin`), `--from <iso>` / `--to <iso>` (map `dateFrom`/`dateTo`), `--face <profile-id>` (maps `faceProfileId`).
  - RBAC: all roles may list within scope (`Viewer` read-only on assigned cameras, per `06-api-spec.md` §1.8).

  ```console
  $ sentinel events list --site home --min-threat 70 --format table
  id          camera     threat  summary
  ev_9f21      porch      82      loitering, unknown face
  ev_9e0c      driveway   74      crossing after midnight
  ```

- `sentinel events get <id>` — detailed event payload (mirrors `GET /events/:id`), including snapshot reference, timeline, behavior flags, and `threat_score_breakdown`:

  ```console
  $ sentinel events get ev_9f21 --site home
  {"id":"ev_9f21","camera":"porch","threat_score":82,"threat_score_breakdown":{"loitering":40,"face_unknown":30,"night":12},"behavior_flags":["loitering"],"snapshot":"snap_9f21.jpg"}
  ```

- `sentinel events bookmark <id>` — bookmark an event to prevent automatic retention pruning (mirrors `POST /events/:id/bookmark`):

  ```console
  $ sentinel events bookmark ev_9f21 --site home
  {"id":"ev_9f21","bookmarked":true}
  ```

- Face-review commands (mirror `06-api-spec.md` §1.6; enrollment/assignment enforce `07-security.md` §2.4 — `Operator`/`Viewer` get `403 site_forbidden` on writes):
  - `sentinel faces unassigned --site <site-id>` — list unassigned `face_recognitions` awaiting review (mirrors `GET /faces/unassigned`).
  - `sentinel faces assign <recognition-id> --profile <profile-id> --site <site-id>` — assign a recognition to a profile (mirrors `POST /faces/recognitions/:id/assign`).
  - `sentinel faces reject <recognition-id> --site <site-id>` — reject/discard a recognition (mirrors `POST /faces/recognitions/:id/reject`).
  - `sentinel faces history <profile-id> --site <site-id>` — visitor history: first seen, last seen, visit count, recent recognitions (mirrors `GET /faces/profiles/:id/history`).

  ```console
  $ sentinel faces unassigned --site home
  {"unassigned":[{"id":"fr_112","snapshot":"snap_112.jpg","similarity":0.81},{"id":"fr_113","snapshot":"snap_113.jpg","similarity":0.66}]}
  ```

## 3. Management commands (implemented: cli/)

Management commands mirror `06-api-spec.md` §§1.2–1.4, §1.6 (profiles), and §1.7 (channels). Every command takes `--site`; cross-site access returns `403 site_forbidden`. RBAC allow/403 follows `06-api-spec.md` §1.8: `Owner` and `Site-Admin` allow in scope; `Operator`/`Viewer` get 403 on writes (reads per §1.8). Every delete/remove/disable requires `--confirm` (without it, print the planned action and exit 2).

- `cameras` (mirrors §1.2):
  - `sentinel cameras list --site <site-id>` — list registered video sources (mirrors `GET /cameras`).
  - `sentinel cameras create --name <name> --rtsp <url> --site <site-id>` — register a camera, provisioned in Frigate without manual config edits (mirrors `POST /cameras`).
  - `sentinel cameras update <id> [--name/--retention-days] --site <site-id>` (mirrors `PUT /cameras/:id`).
  - `sentinel cameras remove <id> --site <site-id> --confirm` — remove a camera; existing Frigate recordings are kept (mirrors `DELETE /cameras/:id`).
  - `sentinel cameras ptz <id> --action <up|down|left|right|stop|preset> [--preset] [--speed] --site <site-id>` — drive a PTZ-capable ONVIF camera (mirrors `POST /cameras/:id/ptz`).

  ```console
  $ sentinel cameras create --name porch --rtsp rtsp://cam1/stream --site home
  {"id":"cam_porch","name":"porch","site":"home"}
  ```

- `zones` (mirrors §1.3):
  - `sentinel zones list --camera <id> --site <site-id>` (mirrors `GET /cameras/:id/zones`).
  - `sentinel zones create --camera <id> --name <name> --polygon <coords> --site <site-id>` (mirrors `POST /cameras/:id/zones`).
  - `sentinel zones update <id> --site <site-id>` (mirrors `PUT /zones/:id`).
  - `sentinel zones remove <id> --site <site-id> --confirm` — cascades to dependent rules (mirrors `DELETE /zones/:id`).
- `rules` (mirrors §1.4):
  - `sentinel rules list [--camera/--zone/--enabled] --site <site-id>` (mirrors `GET /rules`).
  - `sentinel rules create --object-type <type> [--camera/--zone] [--start/--end] [--min-threat] --site <site-id>` (mirrors `POST /rules`).
  - `sentinel rules update <id> --site <site-id>` (mirrors `PUT /rules/:id`).
  - `sentinel rules disable <id> --site <site-id> --confirm` / `sentinel rules enable <id> --site <site-id>` (mirror `PATCH /rules/:id/enable`).
  - `sentinel rules remove <id> --site <site-id> --confirm` (mirrors `DELETE /rules/:id`).
- `channels` (mirrors §1.7):
  - `sentinel channels list --site <site-id>` — channels and their enabled/rate-limit state (mirrors `GET /notifications/channels`).
  - `sentinel channels configure <channel> [--enable/--threshold] --site <site-id>` — configure or disable a channel (mirrors `PUT /notifications/channels/:channel`); disabling requires `--confirm`.
  - `sentinel channels test <channel> --site <site-id>` — send a test notification (mirrors `POST /notifications/channels/:channel/test`).
- `faces` profiles/enroll (mirrors §1.6):  - `sentinel faces profiles --site <site-id>` — list registered face profiles (mirrors `GET /faces/profiles`).
  - `sentinel faces create --name <name> [--role] [--notes] --site <site-id>` — create a profile; `--role` takes the face-identity tier, never an RBAC role (mirrors `POST /faces/profiles`).
  - `sentinel faces enroll <id> --image <path> --site <site-id>` — upload a sample image for a `pgvector` enrollment embedding (mirrors `POST /faces/profiles/:id/enroll`).
  - `sentinel faces delete <id> --site <site-id> --confirm` — remove a profile and its enrolled embeddings (mirrors `DELETE /faces/profiles/:id`).
- `users` and `sites` (mirror §1.1 user/site rows, FR-MT-01):
  - `sentinel users list --site <site-id>` — roster with memberships (mirrors `GET /users`).
  - `sentinel users create --name <username> --password <secret> --site <site-id>` — create a login-capable user (mirrors `POST /users`).
  - `sentinel users delete <id> --site <site-id> --confirm` (mirrors `DELETE /users/:id`).
  - `sentinel users reset-mfa <id> --site <site-id> --confirm` — lockout recovery (mirrors `POST /users/:id/reset-mfa`).
  - `sentinel users set-role --user <id> --role <Owner|Site-Admin|Operator|Viewer> --site <site-id>` (mirrors `PUT /users/sites/:siteId/members/:userId`).
  - `sentinel users remove-member --user <id> --site <site-id> --confirm` (mirrors `DELETE /users/sites/:siteId/members/:userId`).
  - `sentinel sites list` — readable with auth alone (mirrors `GET /sites`).
  - `sentinel sites create --name <name> [--org] --site <site-id>` (mirrors `POST /sites`).
  - `sentinel sites invite --user <id> --role <role> --site <site-id>` (mirrors `POST /sites/invite`).

## 4. Ops commands (implemented: cli/)

Ops commands mirror the system endpoints in `06-api-spec.md` §1.1, the storage estimate in §1.2, and the analytics summary in §1.5. All commands take `--site`; audit reads are per-tenant scoped. On 429 the command prints a retry hint and exits 4 (per §1 conventions and `07-security.md` §4). `Viewer`/`Operator` reads follow `07-security.md` §2.5 (assigned cameras/sites, no snapshot export for `Viewer`).

- `sentinel health --site <site-id>` — aggregated health: CPU, RAM, disk, per-camera online/offline, AI subsystem status (mirrors `GET /system/health`):

  ```console
  $ sentinel health --site home
  {"cpu_pct":22,"ram_pct":41,"disk_pct":63,"cameras":{"online":3,"offline":0},"ai":{"behavior":"ok","face":"ok"}}
  ```

- `sentinel hardware-profile --site <site-id>` — detected hardware profile (Development/Budget/Recommended/Performance) and resulting enabled feature flags (mirrors `GET /system/hardware-profile`, FR-HOS-03).
- `sentinel storage-estimate --camera <id> --site <site-id>` — estimated storage usage/runway from resolution, bitrate, and `retention_days` (mirrors `GET /cameras/:id/storage-estimate`, FR-STORE-01).
- `sentinel audit-log [--user/--action/--from/--to] --site <site-id>` — paginated per-tenant audit trail (mirrors `GET /audit-log`, NFR-SEC-05); cross-site reads require `Owner`, others are scoped to assigned sites.
- `sentinel analytics summary [--camera/--from/--to] --site <site-id>` — aggregate stats: event volume trends, zone activity (mirrors `GET /analytics/summary`).

## 5. MCP tool surface (implemented: cli/src/mcp.ts stdio + cli/src/mcp-http.ts HTTP)

The MCP server runs over stdio (spawned as a subprocess by the agent host — no ports, no TLS) and over Streamable HTTP (`cli/src/mcp-http.ts`, Bearer `SENTINEL_TOKEN`, `SENTINEL_MCP_PORT` default 8099, same tool names and `confirm` gating). One tool per operation group, named exactly `sentinel_<group>_<op>` (all-lowercase snake_case). Every tool takes a required `site_id` string (maps `X-Site-ID` / the `site:{id}` claim, following the WebSocket `site:{id}` rooms in `06-api-spec.md` §2 and the MQTT site-claim ACLs in §3); cross-scope calls return `site_forbidden` error structs. Write tools take a required `confirm: true` boolean (mirroring the CLI `--confirm` rule in §1).

| Tool | Mirrors (§§2–4 CLI) | Input (all require `site_id`) | Notes |
|---|---|---|---|
| `sentinel_events_search` | `events list` | `site_id`, `camera`, `zone`, `min_threat`, `from`, `to`, `face` | paginated, same filter semantics as `GET /events` |
| `sentinel_events_get` | `events get` | `site_id`, `id` | includes `threat_score_breakdown` |
| `sentinel_events_bookmark` | `events bookmark` | `site_id`, `id`, `confirm: true` | prevents retention pruning |
| `sentinel_faces_unassigned` | `faces unassigned` | `site_id` | review queue |
| `sentinel_faces_assign` | `faces assign` | `site_id`, `id`, `profile` | RBAC-gated per §1.8 |
| `sentinel_faces_reject` | `faces reject` | `site_id`, `id`, `confirm: true` | RBAC-gated per §1.8, destructive |
| `sentinel_faces_history` | `faces history` | `site_id`, `id` | first/last seen, visit count |
| `sentinel_faces_profiles` | `faces profiles` | `site_id` | list profiles |
| `sentinel_faces_create` | `faces create` | `site_id`, `name`, `role`, `notes` | `role` is the face-identity tier, never an RBAC role |
| `sentinel_faces_update` | `faces update` | `site_id`, `id` + fields | RBAC-gated per §1.8 |
| `sentinel_faces_delete` | `faces delete` | `site_id`, `id`, `confirm: true` | destructive |
| `sentinel_faces_enroll` | `faces enroll` | `site_id`, `id`, `image` | multipart upload |
| `sentinel_cameras_list/create/update/remove` | `cameras …` | `site_id` + per-op fields; `confirm: true` on `remove` | `remove` keeps Frigate recordings |
| `sentinel_zones_list/create/update/remove` | `zones …` | `site_id` + per-op fields; `confirm: true` on `remove` | `remove` cascades to rules |
| `sentinel_rules_list/create/update/enable/disable/remove` | `rules …` | `site_id` + per-op fields; `confirm: true` on `disable`/`remove` | |
| `sentinel_channels_list/configure/test` | `channels …` | `site_id` + per-op fields; `confirm: true` on disable | |
| `sentinel_system_health` | `health` | `site_id` | CPU/RAM/disk, cameras, AI status |
| `sentinel_system_hardware_profile` | `hardware-profile` | `site_id` | profile + feature flags (FR-HOS-03) |
| `sentinel_system_storage_estimate` | `storage-estimate` | `site_id`, `camera` | runway from bitrate + `retention_days` (FR-STORE-01) |
| `sentinel_audit_query` | `audit-log` | `site_id`, `user`, `action`, `from`, `to` | per-tenant scoped; cross-site reads require `Owner` |
| `sentinel_analytics_summary` | `analytics summary` | `site_id`, `camera`, `from`, `to` | volume trends, zone activity |

Example tool call (JSON-RPC message over stdio, abbreviated):

    {"tool": "sentinel_events_search", "input": {"site_id": "home", "min_threat": 70}}

## 6. Contract mapping and auth (implemented)

Every command (§§2–4) and tool (§5) maps to exactly one `06-api-spec.md` endpoint group. Cross-cutting requirements: FR-MT-02 (RBAC enforced per `06-api-spec.md` §1.8) governs all management writes; FR-MT-03 (site scoping, `403 site_forbidden`) governs every site-scoped call; FR-MT-04 (per-tenant audit, `audit_log.site_id`, 1-year retention) governs `audit-log`. User stories: US-MT-01 (site-admin manages cameras/zones/rules/channels) covers management writes; US-MT-02 (operator scoped view) covers scoped reads; US-MT-03 (viewer read-only, no export) covers read-only access; US-MT-04 (per-site audit trail) covers `audit-log`.

| CLI command | MCP tool | `06-api-spec.md` endpoint | FR / US |
|---|---|---|---|
| `events list` | `sentinel_events_search` | `GET /events` (§1.5) | FR-MT-03 / US-MT-02, US-MT-03 |
| `events get` | `sentinel_events_get` | `GET /events/:id` (§1.5) | FR-MT-03 / US-MT-02, US-MT-03 |
| `events bookmark` | `sentinel_events_bookmark` | `POST /events/:id/bookmark` (§1.5) | FR-MT-03 / US-MT-02 |
| `faces unassigned` | `sentinel_faces_unassigned` | `GET /faces/unassigned` (§1.6) | FR-MT-03 / US-MT-02 |
| `faces assign` | `sentinel_faces_assign` | `POST /faces/recognitions/:id/assign` (§1.6) | FR-MT-02, FR-MT-03 / US-MT-01 |
| `faces reject` | `sentinel_faces_reject` | `POST /faces/recognitions/:id/reject` (§1.6) | FR-MT-02, FR-MT-03 / US-MT-01 |
| `faces history` | `sentinel_faces_history` | `GET /faces/profiles/:id/history` (§1.6) | FR-MT-03 / US-MT-02, US-MT-03 |
| `faces profiles` | `sentinel_faces_profiles` | `GET /faces/profiles` (§1.6) | FR-MT-03 / US-MT-02, US-MT-03 |
| `faces create` | `sentinel_faces_create` | `POST /faces/profiles` (§1.6) | FR-MT-02 / US-MT-01 |
| `faces update` | `sentinel_faces_update` | `PUT /faces/profiles/:id` (§1.6) | FR-MT-02 / US-MT-01 |
| `faces enroll` | `sentinel_faces_enroll` | `POST /faces/profiles/:id/enroll` (§1.6) | FR-MT-02 / US-MT-01 |
| `faces delete` | `sentinel_faces_delete` | `DELETE /faces/profiles/:id` (§1.6) | FR-MT-02 / US-MT-01 |
| `cameras list/create/update/remove/ptz` | `sentinel_cameras_list/create/update/remove/ptz` | `GET`/`POST /cameras`, `PUT`/`DELETE /cameras/:id`, `POST /cameras/:id/ptz` (§1.2) | FR-MT-02 (writes), FR-MT-03 / US-MT-01 (writes), US-MT-02, US-MT-03 (reads) |
| `zones list/create/update/remove` | `sentinel_zones_list/create/update/remove` | `GET`/`POST /cameras/:id/zones`, `PUT`/`DELETE /zones/:id` (§1.3) | FR-MT-02 (writes), FR-MT-03 / US-MT-01 (writes), US-MT-02 (reads) |
| `rules list/create/update/enable/disable/remove` | `sentinel_rules_list/create/update/enable/disable/remove` | `GET`/`POST /rules`, `PUT /rules/:id`, `PATCH /rules/:id/enable`, `DELETE /rules/:id` (§1.4) | FR-MT-02 (writes), FR-MT-03 / US-MT-01 (writes), US-MT-02 (reads) |
| `channels list/configure/test` | `sentinel_channels_list/configure/test` | `GET /notifications/channels`, `PUT /notifications/channels/:channel`, `POST /notifications/channels/:channel/test` (§1.7) | FR-MT-02 (writes), FR-MT-03 / US-MT-01 (writes), US-MT-02, US-MT-03 (reads) |
| `health` | `sentinel_system_health` | `GET /system/health` (§1.1) | FR-MT-03 / US-MT-02, US-MT-03 |
| `hardware-profile` | `sentinel_system_hardware_profile` | `GET /system/hardware-profile` (§1.1) | FR-MT-03 / US-MT-02, US-MT-03 |
| `storage-estimate` | `sentinel_system_storage_estimate` | `GET /cameras/:id/storage-estimate` (§1.2) | FR-MT-03 / US-MT-02 |
| `audit-log` | `sentinel_audit_query` | `GET /audit-log` (§1.1) | FR-MT-04 / US-MT-04 |
| `analytics summary` | `sentinel_analytics_summary` | `GET /analytics/summary` (§1.5) | FR-MT-03 / US-MT-02, US-MT-03 |
| `users list/create/delete/reset-mfa/set-role/remove-member` | `sentinel_users_list/create/delete/reset_mfa/set_role/remove_member` | `GET`/`POST`/`DELETE /users`, `POST /users/:id/reset-mfa`, `PUT`/`DELETE /users/sites/:siteId/members/:userId` (§1.1) | FR-MT-01, FR-MT-02 / US-MT-01 |
| `sites list/create/invite` | `sentinel_sites_list/create/invite` | `GET`/`POST /sites`, `POST /sites/invite` (§1.1) | FR-MT-01 / US-MT-01 |

Grouped rows expand to the full per-verb commands and tools: cameras list, cameras create, cameras update, cameras remove (`sentinel_cameras_list`, `sentinel_cameras_create`, `sentinel_cameras_update`, `sentinel_cameras_remove`); zones list, zones create, zones update, zones remove (`sentinel_zones_list`, `sentinel_zones_create`, `sentinel_zones_update`, `sentinel_zones_remove`); rules list, rules create, rules update, rules enable, rules disable, rules remove (`sentinel_rules_list`, `sentinel_rules_create`, `sentinel_rules_update`, `sentinel_rules_enable`, `sentinel_rules_disable`, `sentinel_rules_remove`); channels list, channels configure, channels test (`sentinel_channels_list`, `sentinel_channels_configure`, `sentinel_channels_test`).

### Auth model (non-interactive)

CLI and MCP authenticate non-interactively with the `SENTINEL_TOKEN` env var (overridable per-invocation via `--token`, per-tool via the host's secret store), holding a JWT access token per `07-security.md` §2.2 (15-minute RS256 expiry; the agent re-reads the env var per invocation, so rotation is picked up without restarts). The `HttpOnly` refresh-cookie flow from `07-security.md` §2.2 is browser-only and excluded for CLI/MCP: there is no browser to store a `SameSite=Strict` cookie, no `/auth/refresh` redirect dance for a subprocess, and persisting a long-lived refresh token on operator disk would widen the exfiltration surface the cookie was designed to narrow — short-lived tokens minted for automation are the stated mechanism instead. Error semantics mirror `06-api-spec.md` §1.0: unknown ids return 404 (exit 1), cross-site or denied-role calls return `403 site_forbidden` (exit 3), and rate-limited calls return 429 with a retry hint (exit 4).
