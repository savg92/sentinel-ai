# 07 - Security & Privacy Specification

## 1. Security Architecture Principles

Sentinel AI follows a **Local-First, Opt-In Egress model**: every core function (recording, detection, rule evaluation, dashboard) operates fully within the local network with no outbound dependency, and the only traffic ever permitted to leave the LAN is explicitly user-enabled (notification delivery, optional remote access). This is a narrower, more accurate framing than "zero-trust" — internal services trust each other within the Docker network by design (no inter-service mTLS in the current milestone); the trust boundary that matters is the LAN/WAN edge.

```mermaid
flowchart LR
    subgraph LAN["Local Network (trusted)"]
        FE["Frigate Web UI<br/>(Sentinel fork)"]
        BE["NestJS API"]
        PG[("PostgreSQL")]
        AI["Python AI Services"]
        REDIS["Redis"]
        FRIGATE["Frigate / go2rtc"]
        MQTT["MQTT Broker"]
    end
    subgraph WAN["External Network (untrusted, opt-in only)"]
        TG["Telegram"]
        SMTP["SMTP Email"]
        PUSH["Push Notification Service"]
    end
    BE -.->|TLS, opt-in only| TG
    BE -.->|TLS, opt-in only| SMTP
    BE -.->|TLS, opt-in only| PUSH
```

No video, snapshot, or face embedding data is ever included in outbound traffic except an explicitly attached notification image the user has opted into (FR-NFS-02); bulk data never leaves the LAN.

---

## 2. Authentication & Authorization

### 2.1 Password Hashing (Argon2id)
All user passwords are hashed using Argon2id prior to storage in PostgreSQL (`users.password_hash`, per `05-data-model.md` §3.10):
- **Memory Cost**: $65{,}536\text{ KB}$ ($64\text{ MB}$)
- **Time Cost (Iterations)**: 3
- **Parallelism**: 4 threads
- **Salt**: 16 cryptographically random bytes generated via OS CSPRNG.

### 2.2 Token Management
- **Access Tokens**: Short-lived JWT (15-minute expiration), signed with **RS256** using a locally-generated asymmetric key pair (private key never leaves the backend container; rotating the key pair invalidates all outstanding tokens).
- **Refresh Tokens**: 7-day tokens stored as `HttpOnly`, `SameSite=Strict` cookies to prevent XSS exfiltration. The `Secure` flag follows `AUTH_COOKIE_SECURE` (enable it wherever the API is served over TLS; plain-HTTP deployments cannot store `Secure` cookies, which breaks silent refresh). Issued/exchanged via `/auth/refresh`; revoked via `/auth/logout` (`06-api-spec.md` §1.1). Each refresh maps to one `refresh_sessions` row: every use rotates (parent revoked, child minted), re-presenting a rotated token revokes the whole family as theft response, and password changes revoke all sessions.
- **Password Rotation**: `POST /auth/password {current, next}` (next ≥ 12 chars) verifies the current secret, re-hashes with Argon2id, and revokes every refresh session — the user re-authenticates everywhere.
- **WebSocket Authentication**: The Socket.io handshake requires a valid access token (passed as a handshake auth parameter, not a query string, to avoid leaking it into server logs); connections without a valid token are rejected before joining any room.

### 2.3 Authorization Model
- **Pre-Milestone 4 state (superseded)**: Single-admin model. Every authenticated user had full access; `users.role` existed in the schema but was not enforced beyond distinguishing "admin" from future roles. Since M4, §§2.4–2.5 are enforced by `TenantGuard`.
- **Milestone 4**: Full RBAC, replacing the single-admin model — see charter §7 and blueprint roadmap. MFA (TOTP, §2.6) is enforced by the global policy for enrolled users; when policy is on, unenrolled users are walked through enrollment before any session is issued. With policy off, account security relies on Argon2id hashing and login rate limiting (§4).
- This phased approach is a deliberate scope decision, not an oversight — it keeps the auth surface small while the platform is single-user, and is revisited before multi-user/multi-site features ship. Forward pointer: Milestone 4 RBAC/view-area proposal in §§2.4–2.5 per ADR-009.

### 2.4 RBAC roles (Milestone 4 — enforced)

Enforced by the global `TenantGuard` plus per-route capabilities (see ADR-009). Four RBAC roles govern login capabilities:

| Capability | Owner | Site-Admin | Operator | Viewer |
|---|---|---|---|---|
| users (invite/remove, assign roles) | allow | deny (own site: assign Operator/Viewer only) | deny | deny |
| cameras (add/update/delete) | allow | allow (assigned sites) | deny | deny |
| zones (create/update/delete) | allow | allow (assigned sites) | deny | deny |
| rules (create/update/delete, enable) | allow | allow (assigned sites) | deny | deny |
| channels (notification config) | allow | allow (assigned sites) | deny | deny |
| faces (enroll/assign/reject) | allow | allow (assigned sites) | deny | deny |
| audit (read per-tenant log) | allow (all sites) | allow (assigned sites) | allow (assigned sites, read) | allow (assigned sites, read) |
| secrets (channel creds, rotation) | allow | deny | deny | deny |

> Callout: an RBAC role governs login capabilities; a face-identity role labels enrolled faces — never interchange them.

### 2.5 View areas (Milestone 4 — enforced)

Enforced server-side on every read path (see ADR-009). A view area is the intersection of 3 axes — Site × Camera-Zone × Data-class:

| Data-class | Owner | Site-Admin | Operator | Viewer |
|---|---|---|---|---|
| video (live + playback, assigned Site × Camera-Zone) | allow | allow (assigned sites) | allow (assigned cameras) | allow (assigned cameras, no snapshot export) |
| metadata (events, threat scores, rule matches) | allow | allow (assigned sites) | allow (assigned cameras) | allow (assigned cameras, read-only) |
| identities (face profiles/recognitions) | allow | allow (assigned sites) | allow (assigned cameras) | allow (names only, no enrollment) |
| audit (per-tenant log) | allow | allow (assigned sites) | read-only | read-only |

Snapshot-export rule: Viewer gets no snapshot/clip export; Operator export follows assigned cameras; Site-Admin/Owner export within scope; all exports write to `audit_log`.

Tenant-isolation notes: Postgres RLS (`current_setting('app.site_id')` policies per `05-data-model.md` §6) backstops API guards; per-tenant camera-credential redaction builds on §3 (full RTSP/ONVIF credentials never cross site scope — serialized redacted form only); WebSocket rooms (`site:{id}`) and MQTT ACLs follow the same tenant context (`06-api-spec.md` §§1.0/1.8).

Per-tenant audit rule: every audit entry carries `audit_log.site_id` with the 1-year minimum retention retained; cross-site reads require Owner.

### 2.6 Multi-Factor Authentication (Milestone 4 — login-only, admin-controlled)

- **Method**: TOTP (RFC 6238, SHA1, 30s step, 6 digits, ±1 step window) with per-user base32 secrets (`users.mfa_secret`, random 20 bytes) and constant-time code compare.
- **Where the challenge lives**: Frigate remains the identity provider. The forked web UI's login page (`web/src/components/auth/AuthForm.tsx`) collects the password, performs Frigate login, then renders Sentinel's TOTP step inline. Sentinel screens never render a login or MFA form: an unauthenticated panel shows a compact sign-in notice linking to `/login?next=<current path>`, and that page silently acquires the existing Frigate session before prompting for the code. `AuthForm` accepts only same-origin `next` paths (rejecting `//` and `/login` to avoid loops).
- **Policy**: the enforcement flag is persisted at runtime in the `settings` table (`mfa.enforce`) and toggled from **Settings → System → Authentication** (`GET/PUT /auth/mfa/config`). `MFA_ENFORCE` (default true) is only the bootstrap/fallback value used when the settings row or database is unavailable. With policy off, login and SSO skip both verification and enrollment; turning it back on re-applies to every subsequent login.
- **Enrollment** (`POST /auth/mfa/setup`, `POST /auth/mfa/enable`, `POST /auth/mfa/disable`): `setup` returns the secret plus an `otpauth://` URL; `enable {code[, mfaToken]}` flips `users.mfa_enabled` only after a valid code; `disable {code}` clears both columns after a valid code. Self-service enrollment and disable live in **Settings → Sentinel AI → Two-factor**; pre-auth enrollment accepts the short-lived `mfaToken`.
- **Login / SSO**: with policy on, a password-valid (or Frigate-SSO) user who is enrolled receives `{mfaRequired: true, mfaToken}` (5-minute `typ: mfa` JWT, no session rights); an unenrolled user receives `{mfaSetupRequired: true, mfaToken, secret, otpauthUrl}`. `POST /auth/mfa/verify {mfaToken, code}` exchanges a valid code for the access token plus refresh cookie. With policy off, both `POST /auth/login` and `POST /auth/frigate` issue tokens directly. Endpoints are rate-limited at 5/min/IP (§4).
- **Administration & recovery**: admins see MFA status and a reset action on the native **Settings → Users** page, backed by `GET /users/roster` and `POST /users/by-username/:username/reset-mfa` (both `@NoSite`, admin-only). Reset clears `mfa_enabled`/`mfa_secret`; the user re-enrolls at next login. The id-based `POST /users/:id/reset-mfa` remains for API clients; a direct DB update is the emergency host-shell path.
- **Audit**: `mfa.enable`, `mfa.disable`, `mfa.reset`, `mfa.policy.enable`, `mfa.policy.disable`, `login.mfa`, and `login.mfa.failure` are written to `audit_log`.

---

## 3. Secrets Management

- **API keys and channel credentials** (Telegram bot token, SMTP credentials, push service keys) are sourced from environment variables or Docker Secrets — never hardcoded, logged, or committed to source control, per SRS NFR-SEC-04.
- **Channel configs at rest** (`notification_channels.config`) are sealed with AES-256-GCM under `CHANNEL_CONFIG_KEY` (generated by `scripts/generate-secrets.sh`, mounted as a Docker Secret); reads decrypt transparently and `GET /notifications/channels` still never serializes secrets. Legacy plaintext rows keep reading; every new write seals. Rotating the key requires re-saving each channel.
- **Camera credentials**: RTSP/ONVIF URLs may embed `user:password@host`. These are stored in `cameras.rtsp_url` and must never be rendered in plaintext in the frontend, logs, or the `/cameras` list response — the API serializes a redacted form (`rtsp://***:***@host`) and returns full credentials only to the internal Frigate provisioning call.
- **Future**: HashiCorp Vault integration is planned as an optional upgrade path for users who want centralized secret rotation (blueprint §Security); not required for MVP.

---

## 4. API & Network Security

- **General Rate Limiting**: NestJS Throttler guards limit REST endpoint requests to 100 requests per minute per IP to prevent abuse. Counters live in Redis (`RedisThrottlerStorage`) so limits hold across replicas and restarts, with process-memory fallback when Redis is unreachable.
- **Auth-Specific Rate Limiting**: `/auth/login` is limited more strictly — 5 attempts per minute per IP with exponential backoff — since a 100/min ceiling is too permissive against credential brute-forcing. Repeated failures are written to the audit log (§5).
- **CORS Protection**: Access control headers restricted strictly to configured local domain/IP origins.
- **Input Validation**: All API request payloads validated via `class-validator` and `class-transformer` schemas to prevent SQL injection and remote code execution.
- **Notification Rate Limiting**: A separate concern from API abuse protection — FR-NFS-03 caps outbound alerts per camera/zone (e.g. 1 per 60s) to prevent alert fatigue, not brute-force protection.

---

## 5. Audit Logging

Per SRS NFR-SEC-05, the following actions are written to `audit_log` (`05-data-model.md` §3.10) from the first release, not deferred to a later milestone:
- Login attempts (success and failure)
- Rule and zone create/update/delete
- Face profile enrollment, assignment, and rejection
- Camera add/update/delete
- Notification channel configuration changes

Audit log entries are retained for a minimum of 1 year regardless of general event retention settings (`05-data-model.md` §4), since they exist specifically to support after-the-fact security review. The retention worker prunes older rows nightly (`AUDIT_RETENTION_DAYS`, default 365).

Tamper evidence: every row carries `prev_hash`/`entry_hash` chained by sha256 over the previous hash plus the canonical row, written through a serialized queue so concurrent requests cannot fork the chain. `GET /audit-log/verify` recomputes the chain and reports the first break, if any. Rows predating the chain (NULL hashes) are skipped, never failed.

Immutability: the trail must survive user lifecycle — `audit_log.user_id` carries **no foreign key** (migration 012 dropped `ON DELETE SET NULL`, which rewrote login rows of deleted users and broke the chain). Deleting a user leaves their UUID in recorded rows; history is never mutated.

---

## 6. Data Privacy & Local Air-Gapping

1. **No External Telemetry**: Sentinel AI contains zero analytics trackers, external CDN scripts, or third-party web fonts. All static dependencies are self-hosted locally.
2. **Local AI Model Storage**: All ML model weights (InsightFace ArcFace, OpenCV models) are downloaded locally during build/deployment and loaded from local filesystem storage.
3. **Video, Snapshots, and Embeddings Stay Local**: Recordings remain under Frigate's local storage; face embeddings and snapshots are never transmitted off the LAN except an attached image explicitly included in a user-configured notification. This directly implements the blueprint's Privacy First principle and SRS NFR-SEC-06.
4. **Storage Encryption**: Database volumes and local snapshot paths support host-level disk encryption (e.g. LUKS on Linux / FileVault on macOS). This is complementary to, not a substitute for, the credential-specific handling in §3 — disk encryption protects data at rest if a drive is physically removed, but does not by itself keep RTSP credentials out of logs or API responses.

---

## 7. Traceability

This document implements SRS §4.3 (NFR-SEC-01..06) in full, and is consumed by `06-api-spec.md` (auth endpoints, WebSocket handshake, audit-log endpoint) and `05-data-model.md` (`users`, `audit_log` tables). Multitenancy deltas (§§2.4–2.5) follow ADR-009.
