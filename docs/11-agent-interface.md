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
