# 11 - Agent Interface: CLI + MCP Tool Surface

> **Status**: Proposed (Milestone 4) — Status: Proposed (Milestone 4). Everything in this document is a specification for a future implementation (see ADR-010); no CLI binary or MCP server ships until Milestone 4.

## 1. Conventions (proposed)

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

## 2. Events commands (proposed)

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

## 3. Management commands (proposed)

Management commands mirror `06-api-spec.md` §§1.2–1.4, §1.6 (profiles), and §1.7 (channels). Every command takes `--site`; cross-site access returns `403 site_forbidden`. RBAC allow/403 follows `06-api-spec.md` §1.8: `Owner` and `Site-Admin` allow in scope; `Operator`/`Viewer` get 403 on writes (reads per §1.8). Every delete/remove/disable requires `--confirm` (without it, print the planned action and exit 2).

- `cameras` (mirrors §1.2):
  - `sentinel cameras list --site <site-id>` — list registered video sources (mirrors `GET /cameras`).
  - `sentinel cameras create --name <name> --rtsp <url> --site <site-id>` — register a camera, provisioned in Frigate without manual config edits (mirrors `POST /cameras`).
  - `sentinel cameras update <id> [--name/--retention-days] --site <site-id>` (mirrors `PUT /cameras/:id`).
  - `sentinel cameras remove <id> --site <site-id> --confirm` — remove a camera; existing Frigate recordings are kept (mirrors `DELETE /cameras/:id`).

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
- `faces` profiles/enroll (mirrors §1.6):
  - `sentinel faces profiles --site <site-id>` — list registered face profiles (mirrors `GET /faces/profiles`).
  - `sentinel faces enroll --name <name> --tier <family|friend|service> --image <path> --site <site-id>` — create a profile and upload a sample image for a `pgvector` enrollment embedding (mirrors `POST /faces/profiles` + `POST /faces/profiles/:id/enroll`). The `--tier` flag takes the face-identity tier, never an RBAC role.
  - `sentinel faces remove-profile <id> --site <site-id> --confirm` — remove a profile and its enrolled embeddings (mirrors `DELETE /faces/profiles/:id`).

## 4. Ops commands (proposed)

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

## 5. MCP tool surface (proposed, stdio)

The MCP server exposes one tool per operation group, mirroring §§2–4 command for command. Transport is stdio only: the model host spawns the server as a subprocess on the same machine (no ports, no TLS, no extra auth layer — consistent with the local-first posture). HTTP/SSE transport is explicitly deferred per ADR-010 §2 option D.

Tool naming is exact snake_case `sentinel_<group>_<op>` (lowercase, underscores only):

- Events: `sentinel_events_search` (§2 `events list`), `sentinel_events_get` (§2 `events get`), `sentinel_events_bookmark` (§2 `events bookmark`).
- Faces: `sentinel_faces_unassigned`, `sentinel_faces_assign`, `sentinel_faces_reject`, `sentinel_faces_history` (§2 face-review commands), plus `sentinel_faces_profiles`, `sentinel_faces_enroll`, `sentinel_faces_remove_profile` (§3 faces profiles/enroll).
- Cameras: `sentinel_cameras_list/create/update/remove` (§3 `cameras`).
- Zones: `sentinel_zones_list/create/update/remove` (§3 `zones`).
- Rules: `sentinel_rules_list/create/update/enable/disable/remove` (§3 `rules`).
- Channels: `sentinel_channels_list/configure/test` (§3 `channels`).
- Ops: `sentinel_system_health`, `sentinel_system_hardware_profile`, `sentinel_system_storage_estimate`, `sentinel_audit_query`, `sentinel_analytics_summary` (§4).

Every tool takes a required `site_id` string parameter (maps `X-Site-ID` / the `site:{id}` claim; cross-scope calls return `site_forbidden` structs mirroring the CLI exit-3 semantics). Every write tool takes a required `confirm: true` boolean (mirrors `--confirm`; without it the tool returns the planned action without executing). Read tools enforce the same RBAC allow/403 as §1.8: `Operator`/`Viewer` calls outside their view area return `site_forbidden`.

## 5. MCP tool surface (proposed, stdio)

The MCP server runs over stdio only (spawned as a subprocess by the agent host — no ports, no TLS; HTTP transport explicitly deferred per ADR-010). One tool per operation group, named exactly `sentinel_<group>_<op>` (all-lowercase snake_case). Every tool takes a required `site_id` string (maps `X-Site-ID` / the `site:{id}` claim, following the WebSocket `site:{id}` rooms in `06-api-spec.md` §2 and the MQTT site-claim ACLs in §3); cross-scope calls return `site_forbidden` error structs. Write tools take a required `confirm: true` boolean (mirroring the CLI `--confirm` rule in §1).

| Tool | Mirrors (§§2–4 CLI) | Input (all require `site_id`) | Notes |
|---|---|---|---|
| `sentinel_events_search` | `events list` | `site_id`, `camera`, `zone`, `min_threat`, `from`, `to`, `face` | paginated, same filter semantics as `GET /events` |
| `sentinel_events_get` | `events get` | `site_id`, `id` | includes `threat_score_breakdown` |
| `sentinel_events_bookmark` | `events bookmark` | `site_id`, `id`, `confirm: true` | prevents retention pruning |
| `sentinel_faces_unassigned` | `faces unassigned` | `site_id` | review queue |
| `sentinel_faces_assign` | `faces assign` | `site_id`, `recognition_id`, `profile_id`, `confirm: true` | RBAC-gated per §1.8 |
| `sentinel_faces_reject` | `faces reject` | `site_id`, `recognition_id`, `confirm: true` | RBAC-gated per §1.8 |
| `sentinel_faces_history` | `faces history` | `site_id`, `profile_id` | first/last seen, visit count |
| `sentinel_faces_enroll` | `faces enroll` | `site_id`, `name`, `tier`, `image`, `confirm: true` | `tier` is the face-identity tier, never an RBAC role |
| `sentinel_cameras_list/create/update/remove` | `cameras …` | `site_id` + per-op fields; `confirm: true` on `remove` | `remove` keeps Frigate recordings |
| `sentinel_zones_list/create/update/remove` | `zones …` | `site_id` + per-op fields; `confirm: true` on `remove` | `remove` cascades to rules |
| `sentinel_rules_list/create/update/enable/disable/remove` | `rules …` | `site_id` + per-op fields; `confirm: true` on `disable`/`remove` | |
| `sentinel_channels_list/configure/test` | `channels …` | `site_id` + per-op fields; `confirm: true` on disable | |
| `sentinel_system_health` | `health` | `site_id` | CPU/RAM/disk, cameras, AI status |
| `sentinel_system_hardware_profile` | `hardware-profile` | `site_id` | profile + feature flags (FR-HOS-03) |
| `sentinel_system_storage_estimate` | `storage-estimate` | `site_id`, `camera` | runway from bitrate + `retention_days` (FR-STORE-01) |
| `sentinel_audit_query` | `audit-log` | `site_id`, `user`, `action`, `from`, `to` | per-tenant scoped; cross-site reads require `Owner` |
| `sentinel_analytics_summary` | `analytics summary` | `site_id`, `camera`, `from`, `to` | volume trends, zone activity |

Example tool call (JSON-RPC over stdio, abbreviated):

```json
{"tool": "sentinel_events_search", "input": {"site_id": "home", "min_threat": 70}}
```
