# 08 - Deployment & Infrastructure Specification

## 1. Containerized Infrastructure Overview

Sentinel AI is deployed using standard Docker Compose configurations. Traefik serves as the unified reverse proxy handling local domain routing and TLS termination for the API and dashboard. Direct camera streaming (Frigate/go2rtc) is intentionally exposed on the LAN outside of Traefik for latency reasons — see §4.

---

## 2. Docker Compose Architecture (`docker-compose.yml`)

```yaml
services:
  traefik:
    image: traefik:v3.0
    container_name: sentinel_traefik
    command:
      - "--providers.docker=true"
      - "--providers.docker.exposedbydefault=false"
      - "--entrypoints.web.address=:80"
      - "--entrypoints.web.http.redirections.entrypoint.to=websecure"
      - "--entrypoints.websecure.address=:443"
      - "--providers.file.directory=/etc/traefik/dynamic"
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
      - ./config/traefik/dynamic:/etc/traefik/dynamic:ro
      - ./config/traefik/certs:/certs:ro
    labels:
      # Dashboard is only reachable via its own routed host + basic-auth middleware,
      # never bound directly to a host port.
      - "traefik.enable=true"
      - "traefik.http.routers.traefik-dashboard.rule=Host(`traefik.sentinel.local`)"
      - "traefik.http.routers.traefik-dashboard.service=api@internal"
      - "traefik.http.routers.traefik-dashboard.middlewares=traefik-auth"
      - "traefik.http.middlewares.traefik-auth.basicauth.usersfile=/etc/traefik/dynamic/traefik-users.htpasswd"

  postgres:
    image: pgvector/pgvector:pg18
    container_name: sentinel_postgres
    environment:
      POSTGRES_DB: sentinel_ai
      POSTGRES_USER: sentinel
      POSTGRES_PASSWORD_FILE: /run/secrets/db_password
    volumes:
      - postgres_data:/var/lib/postgresql/data
    secrets:
      - db_password
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U sentinel -d sentinel_ai"]
      interval: 10s
      timeout: 5s
      retries: 5

  redis:
    image: redis:7-alpine
    container_name: sentinel_redis
    command: redis-server --appendonly yes --requirepass_file /run/secrets/redis_password
    volumes:
      - redis_data:/data
    secrets:
      - redis_password
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 5s
      retries: 5

  mosquitto:
    image: eclipse-mosquitto:2.0
    container_name: sentinel_mosquitto
    volumes:
      - ./config/mosquitto/mosquitto.conf:/mosquitto/config/mosquitto.conf # password_file + acl_file auth; anonymous access disabled
      - ./config/mosquitto/passwd:/mosquitto/config/mosquitto_passwd:ro
      - ./config/mosquitto/acl.conf:/mosquitto/config/acl.conf:ro
      - mosquitto_data:/mosquitto/data
    # Not published to the host: only Frigate and Sentinel services need it,
    # and both reach it over the internal Docker network.

  frigate:
    image: ghcr.io/blakeblackshear/frigate:stable
    container_name: sentinel_frigate
    shm_size: "1024mb"
    # /dev/bus/usb (Coral TPU) is only mounted on the Performance profile.
    # On Budget/Recommended profiles without a TPU, omit this device via a
    # docker-compose.<profile>.yml override rather than requiring `privileged: true`
    # unconditionally — Budget-tier (Raspberry Pi 5) hardware has no TPU per the
    # defined hardware profiles and should not require privileged mode to boot.
    devices:
      - /dev/bus/usb:/dev/bus/usb # Performance profile only; omit on Budget/Recommended
    volumes:
      - /etc/localtime:/etc/localtime:ro
      - ./config/frigate.yml:/config/config.yml
      - frigate_media:/media/frigate
    ports:
      - "8554:8554" # RTSP relay (LAN-only)
      - "8555:8555/tcp" # WebRTC (LAN-only)
      - "8555:8555/udp"
    # Frigate's own web UI (5000) is intentionally NOT published; only accessed
    # internally by the backend. All operator-facing traffic goes through the
    # Sentinel dashboard, not Frigate's UI directly.
    # Camera onboarding from the dashboard provisions Frigate for real: the
    # backend owns ONLY the sentinel-managed section of frigate.yml (mounted
    # read-write; hand-maintained blocks are never touched), writes the new
    # camera block with transport-tuned ffmpeg args, and restarts Frigate via
    # POST /api/restart (no auth on the internal network; raw body, never a
    # JSON content-type — FastAPI parses that to dict and the handler crashes).
    # The API returns `provisioning: {ok, reason}` and every failure defers
    # with a reason instead of failing onboarding. Two hard-won constraints:
    # (1) frigate needs `restart: unless-stopped`, otherwise the restart POST
    # stops the container permanently; (2) NEVER use Frigate's
    # /api/config/save — it rewrites the file as single-line JSON (comments
    # destroyed) with an MQTT password placeholder that breaks auth.

  backend:
    build:
      context: ./backend
      dockerfile: Dockerfile
    container_name: sentinel_backend
    environment:
      DATABASE_URL_FILE: /run/secrets/database_url
      REDIS_URL_FILE: /run/secrets/redis_url
      MQTT_URL_FILE: /run/secrets/mqtt_url
      JWT_PRIVATE_KEY_FILE: /run/secrets/jwt_private_key
      JWT_PUBLIC_KEY_FILE: /run/secrets/jwt_public_key
      TELEGRAM_BOT_TOKEN_FILE: /run/secrets/telegram_bot_token
      SMTP_CREDENTIALS_FILE: /run/secrets/smtp_credentials
      HARDWARE_PROFILE: auto # auto | development | budget | recommended | performance — see FR-HOS-03
    secrets:
      - database_url
      - redis_url
      - mqtt_url
      - jwt_private_key
      - jwt_public_key
      - telegram_bot_token
      - smtp_credentials
    volumes:
      - snapshot_data:/data/snapshots
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
      mosquitto:
        condition: service_started
    labels:
      - "traefik.enable=true"
      - "traefik.http.routers.backend.rule=Host(`sentinel.local`) && PathPrefix(`/api`, `/socket.io`)"
      - "traefik.http.routers.backend.entrypoints=websecure"
      - "traefik.http.routers.backend.tls=true"

  ai-service:
    build:
      context: ./ai-service
      dockerfile: Dockerfile
    container_name: sentinel_ai_service
    environment:
      MODEL_PATH: /models
      HARDWARE_PROFILE: auto
    volumes:
      - ai_models:/models
      - snapshot_data:/data/snapshots
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy

  frontend:
    build:
      context: ./frontend
      dockerfile: Dockerfile
    container_name: sentinel_frontend
    labels:
      - "traefik.enable=true"
      - "traefik.http.routers.frontend.rule=Host(`sentinel.local`)"
      - "traefik.http.routers.frontend.entrypoints=websecure"
      - "traefik.http.routers.frontend.tls=true"

volumes:
  postgres_data:
  redis_data:
  mosquitto_data:
  frigate_media:
  ai_models:
  snapshot_data:

secrets:
  db_password:
    file: ./secrets/db_password.txt
  database_url:
    file: ./secrets/database_url.txt
  redis_password:
    file: ./secrets/redis_password.txt
  redis_url:
    file: ./secrets/redis_url.txt
  mqtt_url:
    file: ./secrets/mqtt_url.txt
  jwt_private_key:
    file: ./secrets/jwt_private_key.pem
  jwt_public_key:
    file: ./secrets/jwt_public_key.pem
  telegram_bot_token:
    file: ./secrets/telegram_bot_token.txt
  smtp_credentials:
    file: ./secrets/smtp_credentials.txt
```

---

## 2.1 Choosing the recorder (Frigate or LightNVR)

Sentinel is an event/AI layer on top of a recorder. Exactly one recorder runs
at a time; the backend talks to it through `backend/src/nvr/` and selects the
driver from `NVR_PROVIDER`.

```dotenv
# .env — keep both lines in sync, then `docker compose up -d`
COMPOSE_PROFILES=frigate   # frigate | lightnvr
NVR_PROVIDER=frigate       # frigate | lightnvr
```

| | Frigate (default) | LightNVR |
| :--- | :--- | :--- |
| Container | `frigate` profile, pinned image digest | `lightnvr` profile, `ghcr.io/opensensor/lightnvr` |
| Camera provisioning | Managed section of `config/frigate.yml` + restart | REST camera CRUD, no restart |
| Live view | `/api/<camera>/latest.jpg` | `/go2rtc/api/frame.jpeg?src=<camera>` |
| Playback | HLS ranges under `/vod` | whole MP4 recordings (`recordingId` rows) |
| Events | `frigate/events` | `lightnvr/detections/<stream>` (legacy JSON) |
| Web UI | not published | not published |

LightNVR notes:

- Its `lightnvr.ini` cannot expand environment variables. The
  `docker-entrypoint.sh` → `scripts/lightnvr-entrypoint.sh` wrapper rewrites the
  Sentinel-owned keys (web auth, MQTT, retention) on every boot; everything else
  stays editable from the LightNVR UI. State lives in the `lightnvr_config`,
  `lightnvr_database`, `lightnvr_recordings` and `lightnvr_models` volumes.
- LightNVR reuses the existing `frigate` MQTT account (the ACL grants it
  `lightnvr/#` write), so `FRIGATE_MQTT_PASSWORD` must stay exported for
  compose even when only the LightNVR profile runs.
- Set `LIGHTNVR_PASSWORD` before the first boot. LightNVR only reads it when it
  creates the admin account; changing it later requires the LightNVR UI.
- LightNVR publishes detections only when its own detection source is
  configured (API detector or ONVIF events). Sentinel ingests the payload and
  maps `person`/`car`/`vehicle`/`dog`/`cat` to its durable classes; `motion`
  and other labels stay ephemeral.
- LightNVR has no arbitrary-range export endpoint. "Download here" therefore
  returns the whole recording segment that covers the requested time; playback
  behaves the same way.

---

## 3. Secrets & Environment Configuration

Per `07-security.md` §3, no credential is ever hardcoded in the compose file or committed to source control. All secrets are generated at first setup and referenced via `_FILE`-suffixed environment variables that the backend reads at startup, consistent with the Docker Secrets pattern already used for `db_password`.

```bash
./scripts/generate-secrets.sh
# Creates secrets/* (DB, Redis, MQTT service account, JWT keypair) and
# config/mosquitto/passwd (service account, via mosquitto_passwd when
# mosquitto-clients is installed — otherwise the script prints the exact
# fallback command). Per-site edge credentials afterwards:
# ./scripts/mqtt-add-site-user.sh <site-id>
# Telegram/SMTP credentials are populated manually by the user during onboarding,
# since they're optional per FR-NFS-04 (notifications never gate core functionality).
```


Non-secret, environment-varying configuration (hostnames, ports, hardware profile override) belongs in a `.env` file at the repo root, not in secrets — see `.env.example` for the full list.

### 3.1 Deployment topology (single host, remote Frigate nodes bridged)

The supported topology is one host running the full Compose stack: every service on the internal Docker network, multi-tenancy expressed as logical sites (`site_id`), never as extra hosts. A remote Frigate NVR (garage, gatehouse) joins by bridging its broker into ours: copy `config/mosquitto/bridge.conf.template` per node so the remote `frigate/#` tree lands under `frigate-remote/<node>/`; the ingest service subscribes those topics and namespaces cameras as `<node>/<camera>`, so duplicate camera names on different nodes never collide. Multi-host full-Sentinel fleets (two backends sharing one store) are an explicit non-goal — the single-host design is what keeps the system operable by one maintainer with no VPN, relay, or cross-host secret distribution.

### 3.2 MQTT credentials and ACLs

The broker enforces `config/mosquitto/acl.conf`: anonymous access off, the `sentinel` service account holds `sentinel/#` plus `frigate/#` and `lightnvr/#` read, and each per-site edge credential (broker username equals the site id) is confined by pattern to `sentinel/<site-id>/#`. The `frigate` account writes `frigate/#` and (when the LightNVR profile is active) `lightnvr/#`. Backend publishers resolve the owning site server-side and publish on its namespace (`06-api-spec.md` §3).

---

## 4. TLS & Reverse Proxy Routing

- Traefik terminates TLS for the dashboard and API (`sentinel.local`, ports 80→443 redirect), matching the HTTPS base URL defined in `06-api-spec.md` §1.
- A locally-trusted certificate (e.g. via `mkcert`) is mounted at `./config/traefik/certs`; production/remote-access deployments may instead use Let's Encrypt via Traefik's ACME provider.
- **Frigate/go2rtc stream ports (8554, 8555) are deliberately exposed directly on the host, bypassing Traefik.** This is a conscious latency trade-off (WebRTC/RTSP relaying through an HTTP reverse proxy adds overhead) rather than an oversight, and is acceptable under the Local-First, Opt-In Egress model (`07-security.md` §1) because these ports are LAN-only and never forwarded to the WAN. Frigate's own web UI is not published at all — the Sentinel dashboard is the only operator-facing surface.
- The Traefik dashboard is routed behind its own host + basic-auth middleware rather than bound to a bare host port, closing the auth gap in the original config.

---

## 5. Hardware Profile Awareness

Per FR-HOS-03, the active hardware profile (Development/Budget/Recommended/Performance) determines which features and device mounts are active:

| Profile | Compose Override | Notes |
| :--- | :--- | :--- |
| Development | `docker-compose.dev.yml` | Mock face provider; no TPU device mount |
| Budget | `docker-compose.budget.yml` | No TPU device mount; reduced AI service resource limits |
| Recommended | `docker-compose.yml` (base) | No TPU; Frigate-native face recognition |
| Performance | `docker-compose.performance.yml` | Adds `/dev/bus/usb` (Coral TPU) and/or NVIDIA `runtime: nvidia` |

`HARDWARE_PROFILE=auto` (default) triggers runtime detection by the Health & Observability service; operators may pin a specific profile for troubleshooting.

---

## 6. Optional Monitoring Stack

Disabled by default, per the blueprint's Observability section. Enabled via a separate compose file (`docker-compose.monitoring.yml`) so base deployments stay lightweight:

```bash
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml up -d
```

This adds Prometheus (scraping the backend's Prometheus-compatible metrics endpoint, FR-HOS-04), Grafana, and optionally Uptime Kuma for external-facing uptime checks.

---

## 7. Update Strategy

- **Development**: Manual `docker compose pull && docker compose up -d`.
- **Production**: A one-click update path is exposed from the dashboard settings page, which runs the equivalent pull/up sequence server-side after a confirmation prompt.
- **Watchtower**: Supported as an optional, opt-in service for fully automatic updates — **disabled by default**, since unattended updates to a security system carry real risk (e.g. an update landing mid-incident). Operators who want it can add it via `docker-compose.watchtower.yml`.

## 7.1 Backup & Restore (Evidence Safety)

Recording loss is evidence loss: schedule `./scripts/backup.sh` from host cron (nightly recommended) — it dumps Postgres in custom format plus the snapshots volume, keeps 7 daily dumps and 4 snapshot archives, and prints a restore check. Restore with `./scripts/restore.sh [--dry-run|--force] <dump>` against a stopped stack, then re-run `./scripts/verify-stack.sh`. Drill the restore on spare hardware before trusting it: an untested backup is not a backup.

---

## 8. Deployment Commands

```bash
# One-time setup: generate all secrets (see §3)
./scripts/generate-secrets.sh

# Launch the base stack in the background
docker compose up -d

# Launch with a specific hardware profile override
docker compose -f docker-compose.yml -f docker-compose.performance.yml up -d
```

### Self-Healing & Health Monitoring
- Containers specify standard Docker `healthcheck` declarations; `ai-service` and `backend` now correctly depend on Redis health, not just Postgres, since both are BullMQ consumers.
- The Sentinel AI backend monitors sub-service uptime and surfaces diagnostic health indicators on the dashboard settings page and via `GET /system/health` (`06-api-spec.md` §1.1).
- Frigate reopens dropped camera streams on its own, and the dashboard's live-view player retries automatically. A camera whose *provisioning* deferred (phone offline, wrong IP) never retries by itself — use the **Reconnect** button on `/cameras` (or `POST /cameras/:id/provision`), which re-runs the full gated path.

### Live-view latency knobs

Latency is dominated by the backend→Frigate snapshot hop, not the camera (ADR-006 §7). Three levers, in order of effect:

| Lever | Where | Effect |
|---|---|---|
| `detect.fps` per camera (10 = current default in `config/frigate.yml`) | `config/frigate.yml` | Halving it doubles snapshot staleness. 10fps costs ~1 core per 2–3 cameras on CPU detectors; watch `docker stats sentinel_frigate`. |
| Poll interval + duplicate suppression | `backend/src/cameras/cameras.controller.ts` (`pause(150)`) | Tuned to the source frame rate; faster polling than the source just re-reads the same JPEG. |
| Camera-side resolution/quality (IP Webcam: `GET /settings/video_size?set=WxH`) | the camera's own HTTP API | Lower resolution reduces encode+transmit time (and is required for its RTSP encoder to stay clean above 640×480 on the a52 unit). |

Cameras that change IP (phone DHCP leases) break every path at once — a static DHCP reservation is the single highest-value fix on this platform.

---

## 9. Traceability

This document implements the blueprint's Update Strategy and Observability sections, SRS FR-HOS-03/04 (hardware detection, metrics export), and `07-security.md` §3 (secrets management) end-to-end at the infrastructure level.
