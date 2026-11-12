# 06 - API & Messaging Specification

## 1. REST API Specification (NestJS Backend)

Base URL: `https://<host>/api/v1` (TLS terminated at Traefik; plain HTTP only for local dev). All endpoints below require `Yes` auth unless noted, via a short-lived JWT (15 min) issued by `/auth/login`.

### 1.0 Tenant context (Milestone 4 — enforced)

Enforced by the global `TenantGuard` (see ADR-009). Every site-scoped request carries tenant context via the `X-Site-ID` header (site path-scoping rule: `:id` resources resolve only within the header's site; cross-site ids return `403 site_forbidden` even when the row exists). Missing membership for the site, or a capability the caller's RBAC role lacks, returns `403 site_forbidden` with body `{"error":"site_forbidden"}` — never `404` masking, so clients can distinguish "no access" from "no such object".

### 1.1 Authentication & System
| Method | Endpoint | Description | Auth Required |
| :--- | :--- | :--- | :--- |
| `POST` | `/auth/login` | Authenticate user; returns tokens, or an MFA step (`mfaRequired` + `mfaToken`, or `mfaSetupRequired` + `mfaToken` + `secret` + `otpauthUrl` when enforcement catches an unenrolled user) | No |
| `POST` | `/auth/refresh` | Rotate the refresh cookie (parent revoked, child minted; reuse revokes the family) and return a new access token | No |
| `POST` | `/auth/logout` | Revoke the current refresh session and clear the cookie | No |
| `POST` | `/auth/password` | Rotate the password (current verified, Argon2id re-hash, all sessions revoked) | Yes |
| `POST` | `/auth/mfa/setup` | Start TOTP enrollment, return secret + `otpauth://` URL (`07-security.md` §2.6); accepts an `mfaToken` for pre-auth enrollment | Yes |
| `GET` | `/auth/mfa/status` | Current MFA enrollment state (`{mfaEnabled}`) for the caller | Yes |
| `POST` | `/auth/mfa/enable` | Verify a TOTP code and enforce MFA for the user; accepts an `mfaToken` for first enrollment | Yes |
| `POST` | `/auth/mfa/disable` | Verify a TOTP code and clear MFA enrollment | Yes |
| `POST` | `/auth/mfa/verify` | Exchange a 5-minute `mfaToken` plus TOTP code for tokens (second login step) | No |
| `GET` | `/system/health` | Aggregated health: CPU, RAM, disk, per-camera online/offline, AI subsystem status | Yes |
| `GET` | `/system/hardware-profile` | Detected hardware profile (Development/Budget/Recommended/Performance) and resulting enabled feature flags (FR-HOS-03) | Yes |
| `GET` | `/audit-log` | Paginated audit trail (filter by user, action, date) — NFR-SEC-05 | Yes |
| `GET` | `/users` | User roster with per-site memberships (password hashes never serialized) — FR-MT-01 | Yes |
| `POST` | `/users` | Create a login-capable user (`username`, `password` ≥ 8 chars); memberships granted separately | Yes |
| `DELETE` | `/users/:id` | Remove a user and their memberships | Yes |
| `POST` | `/users/:id/reset-mfa` | Clear MFA enrollment (lockout recovery, audited) | Yes |
| `PUT` | `/users/sites/:siteId/members/:userId` | Set a membership RBAC role (`Owner`/`Site-Admin`/`Operator`/`Viewer`) | Yes |
| `DELETE` | `/users/sites/:siteId/members/:userId` | Remove a site membership | Yes |
| `GET` | `/sites` | List sites (readable with auth alone) | Yes |
| `POST` | `/sites` | Create a site (no site header needed; caller must hold `users.manage` in any site; creator becomes Owner of the new site) | Yes |
| `DELETE` | `/sites/:id` | Delete an empty site (Owner of the target site only; default never; 409 while cameras remain; memberships cascade) | Yes |
| `POST` | `/sites/invite` | Invite a user to a site with an RBAC role | Yes |

### 1.2 Cameras & Live Streams
| Method | Endpoint | Description | Auth Required |
| :--- | :--- | :--- | :--- |
| `GET` | `/cameras` | List all registered video sources and live stream URLs (includes `area_ids` — a camera may belong to several areas) | Yes |
| `GET` | `/cameras/:id` | One camera: resolves the name directly (403 cross-site, 404 unknown — detail pages never fall back to a raw id) | Yes |
| `POST` | `/cameras` | Register a new camera (`name`, `rtsp_url` or ONVIF details, `source_type`); provisions it in Frigate without manual config edits (FR-API-03). Display names are per-site: the Frigate key keeps the clean slug on first claim and falls back to `<site8>_<slug>` on collision; a scoped collision is 409, never 500. Names are sanitized to a valid Frigate key (`test-mjpeg` → `test_mjpeg`). Provisioning is gated: URL preflight (HTTP ranged GET / RTSP OPTIONS+DESCRIBE with Digest challenge-response), duplicate-RTSP rejection, then restart Frigate and require real frames — otherwise the write is rolled back. Response carries `provisioning: {ok, reason}` | Yes |
| `POST` | `/cameras/discover/onvif` | ONVIF stream discovery: `host`/`port?`/`username?`/`password?` → `{rtspUrl, profileToken}` via GetCapabilities → GetProfiles → GetStreamUri (fills the add form; `cameras.manage` in current site) | Yes |
| `PUT` | `/cameras/:id` | Update camera name, connection details, or `retention_days`. Rejects `***`-redacted URLs with 400 (the list/detail endpoints redact credentials, so a blind edit would otherwise store literal stars and brick the camera) | Yes |
| `POST` | `/cameras/:id/provision` | Re-run provisioning for an existing row (manual reconnect after a phone returns or a deferred add): same gates as `POST /cameras`, `provisioning: {ok, reason}` returned. Can take minutes — it restarts Frigate and waits for frames | Yes |
| `DELETE` | `/cameras/:id` | Remove a camera and its dependent Sentinel rows (bookmarks, notification log, detection events — NO ACTION FKs, deleted first in order); deprovisions the managed Frigate block by default (never touches Frigate recordings) | Yes |
| `GET` | `/cameras/:id/stream` | Live-view descriptor (MJPEG proxied through the backend, no direct camera/broker access needed) | Yes |
| `GET` | `/cameras/:id/mjpeg` | Live MJPEG multipart stream: recorder snapshots polled every 150ms with unchanged frames suppressed; duplicate viewers share one upstream fetch per 100ms window; camera/site authorization happens once at stream start (no per-frame DB work). Authenticates with a short-lived `?t=` view token (browser `<img>` tags cannot send `Authorization` headers), 400 otherwise | Yes |
| `GET` | `/cameras/:id/mjpeg-token` | Mint a 10-minute camera+site-bound view token for the live player (membership-checked) | Yes |
| `GET` | `/cameras/:id/recordings` | Segments the recorder actually recorded for a time range (`from`, `to`; ISO or epoch), normalized to `{start,end,duration,recordingId?}` plus `provider` — playback (FR-API-04). LightNVR rows carry `recordingId` for whole-file MP4 playback | Yes |
| `GET` | `/cameras/:id/playback-token` | Mint a 2-hour camera+site-bound read token for playback/clip/audio (a playback session outlives the 10-minute live token) | Yes |
| `GET` | `/cameras/:id/vod/*` | Playback proxy. Frigate: HLS (`<frigate_key>/start/<s>/end/<e>/master.m3u8`) with rewritten playlist URIs. LightNVR: `recording/<id>` streamed as MP4 with byte ranges. Both stay token-gated | Token |
| `GET` | `/cameras/:id/clip` | On-demand MP4 export of `start`–`end` (max 6h) streamed from the recorder — evidence download | Token |
| `GET` | `/cameras/:id/audio` | Opt-in live audio relay: backend encodes the camera's audio track to streamable MP3 via ffmpeg; 503 when the camera has no audio track | Token |
| `GET` | `/cameras/:id/storage-estimate` | Estimated storage usage/runway based on resolution, bitrate, and `retention_days` (FR-STORE-01) | Yes |
| `POST` | `/cameras/:id/ptz` | Drive a PTZ-capable ONVIF camera (`action`: up/down/left/right/zoomIn/zoomOut/stop/preset) — 400 without ONVIF control-plane details | Yes |

*Tenant scoping (enforced): all §1.2 routes require `X-Site-ID` membership; camera rows resolve only within the header's site (`403 site_forbidden` otherwise).*

### 1.3 Zones (FR-RES-01)
| Method | Endpoint | Description | Auth Required |
| :--- | :--- | :--- | :--- |
| `GET` | `/cameras/:id/zones` | List detection zones defined for a camera | Yes |
| `POST` | `/cameras/:id/zones` | Create a polygonal detection zone (`name`, `polygon_coords`, `threat_multiplier`) | Yes |
| `PUT` | `/zones/:id` | Update zone geometry or threat multiplier | Yes |
| `DELETE` | `/zones/:id` | Remove a zone (cascades to dependent rules, per data model FK) | Yes |

*Tenant scoping (enforced): all §1.3 routes require `X-Site-ID` membership; zones resolve via parent camera's site (`403 site_forbidden` otherwise).*

**Detection zones vs property areas** — deliberately different concepts, not a rename:

- **Zone** (§1.3): a polygon *inside one camera's frame* with a threat multiplier. Feeds rules and analytics. Managed on the camera detail page.
- **Area** (§1.3a): a named, property-level grouping of cameras (e.g. Front yard, Garage). Drives the Watch page layout. A camera may belong to *several* areas.

### 1.3a Areas (property-level camera groupings)
| Method | Endpoint | Description | Auth Required |
| :--- | :--- | :--- | :--- |
| `GET` | `/areas` | List areas for the current site, each with its member cameras (shared membership: a camera may appear in several areas) | Yes |
| `POST` | `/areas` | Create an area (`name`) | Yes (`cameras.manage`) |
| `PUT` | `/areas/:id` | Rename an area | Yes (`cameras.manage`) |
| `DELETE` | `/areas/:id` | Delete an area; memberships are dropped, cameras are never deleted (`ON DELETE CASCADE` on the join table only) | Yes (`cameras.manage`) |
| `POST` | `/areas/:id/cameras` | Add a camera to an area (`cameraId`) — idempotent (upsert), 400 unknown area/camera, 403 cross-site | Yes (`cameras.manage`) |
| `DELETE` | `/areas/:id/cameras/:cameraId` | Remove one camera from one area (the camera itself survives) | Yes (`cameras.manage`) |

### 1.4 Rules (FR-RES-02, FR-RES-04)
| Method | Endpoint | Description | Auth Required |
| :--- | :--- | :--- | :--- |
| `GET` | `/rules` | List rules (filter by camera, zone, enabled) | Yes |
| `POST` | `/rules` | Create a rule (`object_type`, `camera_id`/`zone_id`, `time_start`/`time_end`, `min_threat_score`) | Yes |
| `PUT` | `/rules/:id` | Update rule conditions | Yes |
| `PATCH` | `/rules/:id/enable` | Enable or disable a rule without deleting it | Yes |
| `DELETE` | `/rules/:id` | Remove a rule | Yes |

*Tenant scoping (enforced): all §1.4 routes require `X-Site-ID` membership; rules resolve only within the header's site (`403 site_forbidden` otherwise).*

### 1.5 Events & Analytics
| Method | Endpoint | Description | Auth Required |
| :--- | :--- | :--- | :--- |
| `GET` | `/events` | Paginated event list. Filters: `camera`, `zone`, `threatScoreMin`, `dateFrom`/`dateTo`, `faceProfileId` (PRD US-09) | Yes |
| `GET` | `/events/:id` | Detailed event payload including snapshot, timeline, behavior flags, and `threat_score_breakdown` | Yes |
| `POST` | `/events/:id/bookmark` | Bookmark event to prevent automatic retention pruning; creates a `recording_bookmarks` row | Yes |
| `GET` | `/analytics/summary` | Aggregate stats (event volume trends, zone activity) from the Analytics Service | Yes |

*Tenant scoping (enforced): all §1.5 routes require `X-Site-ID` membership; events/analytics resolve via parent camera's site (`403 site_forbidden` otherwise).*

### 1.6 Face Recognition Profiles (FR-FRS-01..06)
| Method | Endpoint | Description | Auth Required |
| :--- | :--- | :--- | :--- |
| `GET` | `/faces/profiles` | List registered face profiles | Yes |
| `POST` | `/faces/profiles` | Create new face identity profile (`name`, `role`, `notes`) | Yes |
| `PUT` | `/faces/profiles/:id` | Update profile name/role/notes | Yes |
| `DELETE` | `/faces/profiles/:id` | Remove a profile and its enrolled embeddings | Yes |
| `POST` | `/faces/profiles/:id/enroll` | Upload sample image to compute and store a new `pgvector` enrollment embedding | Yes |
| `GET` | `/faces/profiles/:id/history` | Visitor history: first seen, last seen, visit count, recent recognitions (PRD US-05a, FR-FRS-06) | Yes |
| `GET` | `/faces/unassigned` | List unassigned `face_recognitions` awaiting review (similarity + `hasPhoto`; server file paths never leave the API) (PRD US-05) | Yes |
| `GET` | `/faces/recognitions/:id/photo` | JPEG face crop for a recognition (falls back to the full snapshot for older rows) | Yes |
| `POST` | `/faces/recognitions/:id/promote` | Create a profile from a recognition's face photo, enroll it, and assign the recognition in one step (`name`, `role`) | Yes |
| `POST` | `/faces/recognitions/:id/assign` | Assign an unassigned recognition to a profile (`profile_id`) | Yes |
| `POST` | `/faces/recognitions/:id/reject` | Reject/discard an unassigned recognition | Yes |

*Tenant scoping (enforced): all §1.6 routes require `X-Site-ID` membership; face profiles are site-scoped per `05-data-model.md` §6 (`403 site_forbidden` otherwise).*

### 1.7 Notifications (FR-NFS-01..04)
| Method | Endpoint | Description | Auth Required |
| :--- | :--- | :--- | :--- |
| `GET` | `/notifications/channels` | List configured channels (Telegram, email, push) and their enabled/rate-limit state | Yes |
| `PUT` | `/notifications/channels/:channel` | Configure or disable a channel (credentials, alert threshold) | Yes |
| `POST` | `/notifications/channels/:channel/test` | Send a test notification through the channel | Yes |
| `GET` | `/notifications` | Paginated history of sent notifications (filter by camera, channel, date) | Yes |

*Tenant scoping (enforced): all §1.7 routes require `X-Site-ID` membership; notification history resolves via parent camera's site (`403 site_forbidden` otherwise), while channel configs remain deployment-level and require the `channels.manage` capability.*

*Plugin contract (enforced, ADR-012): every channel is a `ChannelPlugin` in the registry — 8 built-ins plus operator-installed `*.plugin.js` descriptors auto-loaded from `PLUGINS_DIR` at startup. `GET /notifications/channels` exposes each channel's `requiredConfig`; `PUT /notifications/channels/:channel` rejects unknown channels and missing keys at configure time instead of failing at send time.*

*Locale rendering (enforced, ADR-011): channel configs accept an optional `locale` (`en`/`es`/`de`, default `en`); alert headlines and test sends render in that locale. Rule-name reason lines stay operator-defined and are never translated.*

### 1.8 Role × endpoint matrix (enforced)

Enforced by the global `TenantGuard` (see ADR-009; roles per `07-security.md` §2.4):

| Endpoint group | Owner | Site-Admin | Operator | Viewer |
|---|---|---|---|---|
| §1.1 auth/system (`/audit-log` scoped) | allow | allow (assigned sites) | allow (read health, own audit) | allow (read health, own audit) |
| §1.2 cameras & streams | allow | allow (assigned sites) | allow (assigned cameras, read + stream) | allow (assigned cameras, read + stream, no export) |
| §1.3 zones | allow | allow (assigned sites) | 403 | 403 |
| §1.3a areas | allow | allow (assigned sites) | 403 | 403 (read) |
| §1.4 rules | allow | allow (assigned sites) | 403 | 403 |
| §1.5 events & analytics | allow | allow (assigned sites) | allow (assigned cameras) | allow (assigned cameras, read-only) |
| §1.6 faces | allow | allow (assigned sites) | 403 (recognitions read-only where assigned) | 403 (names only) |
| §1.7 notifications | allow | allow (assigned sites) | allow (assigned cameras, read) | allow (assigned cameras, read) |

---

## 2. WebSocket Gateway Specification

URL: `wss://<host>/socket.io` (fanned out via Redis Pub/Sub per `03-architecture.md` §2.10)

*Tenant scoping (enforced): clients join `site:{id}` rooms only; the handshake carries a mandatory site claim validated against `memberships` — connections without a valid site membership are dropped before receiving any frame, so cross-site reads are impossible even on broadcast events.*

### 2.1 Server-to-Client Events

#### `event:new`
Emitted immediately when a detection event is persisted.
```json
{
  "eventId": "c8a9f3b1-3e42-4912-892a-0a4e76812abc",
  "cameraId": "front_door",
  "objectType": "person",
  "threatScore": 75,
  "startTime": "2026-08-02T03:25:00Z",
  "hasSnapshot": true
}
```

#### `threat:alert`
Emitted when an event threat score exceeds the configured alert threshold (e.g. Score $> 70$).
```json
{
  "eventId": "c8a9f3b1-3e42-4912-892a-0a4e76812abc",
  "severity": "CRITICAL",
  "threatScore": 85,
  "reasons": [
    "Person loitering in Restricted Zone (Front Porch)",
    "Time of day: 03:25 AM (Night Multiplier 1.5x)",
    "Unrecognized face identity"
  ]
}
```

#### `face:recognition`
Emitted when a face is matched (or left unassigned) against an event, so the dashboard can surface it for review without polling.
```json
{
  "eventId": "c8a9f3b1-3e42-4912-892a-0a4e76812abc",
  "profileId": null,
  "similarity": 0.41,
  "status": "unassigned"
}
```

#### `notification:sent`
Emitted after a notification is dispatched (or rate-limited/failed), so the dashboard can reflect delivery state in real time.
```json
{
  "eventId": "c8a9f3b1-3e42-4912-892a-0a4e76812abc",
  "channel": "telegram",
  "status": "sent"
}
```

#### `health:update`
Emitted on a periodic interval and on state change (camera online/offline, CPU/memory, AI subsystem status) — backs FR-API-02's real-time health widget without requiring durable storage of ephemeral data.
```json
{
  "cameraId": "front_door",
  "online": true,
  "cpuPercent": 42,
  "memoryPercent": 61,
  "aiStatus": "ok"
}
```

---

## 3. MQTT Topic Scheme

The MQTT broker (Mosquitto by default; swappable per the platform's modularity principle) is the system's sole event bus — Redis is never used as a substitute (see `03-architecture.md` §4).

| Topic Pattern | Publisher | Subscriber | Purpose | Tenant enforcement |
| :--- | :--- | :--- | :--- | :--- |
| `frigate/events` | Frigate NVR | Event Ingest Service | Raw detection event stream (start, update, end) | Pre-tenant ingest path; site resolved at ingest via camera mapping (enforced). |
| `frigate/stats` | Frigate NVR | Health & Observability Service | System performance, FPS, detector temperatures (ephemeral) | Pre-tenant ingest path; stats carry no tenant data (enforced). |
| `sentinel/<site>/events/processed` | Event Pipeline Worker (BullMQ) | WebSocket Gateway, Home Assistant integration | Processed events with threat scores attached | Namespaced publish plus `siteId` stamp; HA subscribes its site namespace and drops mismatches (enforced). |
| `sentinel/<site>/alerts/<camera>` | Notification Engine (mqtt channel) | Home Assistant integration, local automation hubs | Notification-grade alerts per camera, JSON with score + reasons | Namespaced publish plus `siteId` stamp (enforced). |
| `sentinel/<site>/events/rule_matched` | Rule Engine | Local subscribers | Durable "rule matched" events, published for local consumption (SRS IR-01) | Namespaced publish plus `siteId` stamp (enforced). |
| `sentinel/<site>/events/face_recognized` | Face Provider | Local subscribers | Durable "face recognized" events | Namespaced publish plus `siteId` stamp (enforced). |
| `sentinel/<site>/events/notification_sent` | Notification Engine | Local subscribers | Durable "notification sent" events | Namespaced publish plus `siteId` stamp (enforced). |
| `sentinel/<site>/recordings/bookmarked` | Backend API | Local subscribers | Durable "recording bookmarked" events | Publisher stamps the owning site on its namespace (enforced). |
| `sentinel/<site>/commands/face_reindex` | NestJS API | Ingest worker | Trigger re-match of the site's unassigned face queue | Topic site must equal payload `site_id`; workers honor the `SENTINEL_SITE_ID` pin (enforced). |

Broker ACLs (`config/mosquitto/acl.conf`, enforced): anonymous access disabled; the `sentinel` service account holds `sentinel/#` plus `frigate/#` read; per-site edge credentials (provisioned via `scripts/mqtt-add-site-user.sh`, one broker user per site id) are confined by `pattern read sentinel/%u/#` to their own namespace at the broker.

---

## 4. Traceability

Every endpoint group above maps to a functional requirement group in `02-srs.md`: §1.2–1.3 → EIS/API, §1.3 → RES, §1.5 → TAS, §1.6 → FRS, §1.7 → NFS, `/system/*` and `health:update` → HOS, `/cameras/:id/storage-estimate` → STORE. Multitenancy deltas (§1.0 tenant context, §1.8 role matrix, WS `site:{id}` rooms, MQTT ACLs) implement SRS §3.9 FR-MT-01..04 (proposed) per ADR-009. Machine-readable surface for agents (CLI commands plus stdio MCP tools) is specified in `11-agent-interface.md` §§1–6 per ADR-010 (proposed).
