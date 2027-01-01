#!/usr/bin/env bash
# Idempotent, server-agnostic installer for Sentinel AI.
#
# 1. cp .env.host.example .env.host   (fill in your server + cameras)
# 2. ./scripts/install.sh
#
# Everything hardware-, runtime-, and server-specific comes from .env.host;
# the tracked repo and core compose/config stay agnostic.
set -euo pipefail
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$ROOT"

if [ ! -f .env.host ]; then
  echo "missing .env.host — cp .env.host.example .env.host and fill it in" >&2
  exit 1
fi
set -a
# shellcheck disable=SC1091
. ./.env.host
set +a
export PATH="$HOME/.local/bin:$PATH"

RUNTIME=${RUNTIME:-auto}
if [ "$RUNTIME" = auto ]; then
  if docker compose version >/dev/null 2>&1; then RUNTIME=docker
  elif command -v podman >/dev/null 2>&1; then RUNTIME=podman
  else echo "neither Docker Compose nor Podman found" >&2; exit 1; fi
fi
echo "== runtime: $RUNTIME"

if [ "$RUNTIME" = podman ]; then
  # Podman delegates `compose` to a provider plugin; docker-compose v2 works
  # directly against the rootless Podman socket.
  if ! podman compose version >/dev/null 2>&1; then
    arch=$(uname -m)
    case "$arch" in x86_64) a=x86_64 ;; arm64|aarch64) a=aarch64 ;; *) echo "unsupported arch: $arch" >&2; exit 1 ;; esac
    mkdir -p "$HOME/.local/bin"
    echo "== installing compose provider for Podman"
    curl -fsSL -o "$HOME/.local/bin/docker-compose" \
      "https://github.com/docker/compose/releases/download/v2.40.3/docker-compose-linux-$a"
    chmod +x "$HOME/.local/bin/docker-compose"
  fi
  if command -v systemctl >/dev/null 2>&1; then
    systemctl --user enable --now podman.socket >/dev/null 2>&1 || true
  fi
  COMPOSE=(podman compose)
else
  COMPOSE=(docker compose)
fi

echo "== generating secrets"
./scripts/generate-secrets.sh

# Mirror host profile credentials into gitignored .env for compose interpolation.
set_env() {
  local key=$1 value=$2 file=.env
  if grep -q "^${key}=" "$file"; then
    tmp=$(mktemp)
    awk -v k="$key" -v v="$value" 'BEGIN{done=0} $0 ~ "^" k "=" {if(!done){print k "=" v; done=1} next} {print}' "$file" > "$tmp"
    mv "$tmp" "$file"
  else
    printf '%s=%s\n' "$key" "$value" >> "$file"
  fi
}
set_env CAMERA_USER "${CAMERA_USER:-admin}"
set_env CAMERA_PASSWORD "${CAMERA_PASSWORD:-}"
set_env FRIGATE_MQTT_PASSWORD "$(cat secrets/frigate_mqtt_password.txt)"
chmod 600 .env

# Ensure Mosquitto's password file matches the generated service credentials.
if [ "$RUNTIME" = podman ] && [ "$(id -u)" -ne 0 ]; then
  # Reclaim files handed to the container user (1883) on a previous run so
  # the host can rewrite and SELinux-label them before handing them back.
  for f in config/mosquitto/acl.conf config/mosquitto/passwd; do
    [ -e "$f" ] && podman unshare chown 0:0 "$f"
  done
fi
SENTINEL_PW=$(sed -n 's|^mqtt://sentinel:\([^@]*\)@.*|\1|p' secrets/mqtt_url.txt)
FRIGATE_PW=$(cat secrets/frigate_mqtt_password.txt)
mkdir -p config/mosquitto
# Create the file first: otherwise the compose bind mount auto-creates a
# directory at this path when the host has no mosquitto_passwd binary.
touch config/mosquitto/passwd
if command -v mosquitto_passwd >/dev/null 2>&1; then
  mosquitto_passwd -c -b config/mosquitto/passwd sentinel "$SENTINEL_PW"
  mosquitto_passwd -b config/mosquitto/passwd frigate "$FRIGATE_PW"
else
  echo "== generating mosquitto passwd via container"
  # Generate inside the container and stream the file out to stdout; writing
  # into a host bind mount fails under rootless Podman (container uid 1883
  # does not own the host file) and SELinux.
  "${COMPOSE[@]}" run --rm --no-deps --entrypoint sh mosquitto -c \
    'mosquitto_passwd -c -b /tmp/passwd sentinel "$1" && mosquitto_passwd -b /tmp/passwd frigate "$2" && cat /tmp/passwd' \
    _ "$SENTINEL_PW" "$FRIGATE_PW" > config/mosquitto/passwd
fi
chmod 600 config/mosquitto/passwd

echo "== rendering host configs"
python3 scripts/host-config.py

# Label bind mounts while the host user still owns the files: SELinux chcon
# rejects files already chowned to a subuid UID by `podman unshare chown`.
if command -v getenforce >/dev/null 2>&1 && [ "$(getenforce)" = Enforcing ]; then
  chcon -Rt container_file_t secrets config/mosquitto config/traefik/certs \
    config/traefik/dynamic .env config/frigate.host.yml config/frigate.yml
fi
if [ "$RUNTIME" = podman ] && [ "$(id -u)" -ne 0 ]; then
  # Rootless Podman maps only the host UID plus /etc/subuid into containers;
  # the mosquitto image user (1883) must own its bind-mounted ACL/passwd.
  podman unshare sh -c 'chown 1883:1883 config/mosquitto/acl.conf config/mosquitto/passwd && chmod 600 config/mosquitto/acl.conf config/mosquitto/passwd'
fi

echo "== starting stack"
"${COMPOSE[@]}" -f docker-compose.yml -f compose.host.yml up -d --build

echo "== registering cameras"
python3 scripts/host-config.py --print-camera-sql \
  | "${COMPOSE[@]}" exec -T postgres psql -U sentinel -d sentinel_ai

echo "== syncing camera clocks and image settings"
python3 scripts/camera-settings.py --env-file .env.host

echo "== installing periodic camera sync timer"
if command -v systemctl >/dev/null 2>&1 && [ -n "${XDG_RUNTIME_DIR:-}" ]; then
  UNIT_DIR="$HOME/.config/systemd/user"
  mkdir -p "$UNIT_DIR"
  INTERVAL=${CAMERA_TIME_SYNC_MINUTES:-15}
  cat > "$UNIT_DIR/sentinel-camera-settings.service" <<EOF
[Unit]
Description=Sync Sentinel camera OSD clocks and image settings

[Service]
Type=oneshot
WorkingDirectory=$ROOT
ExecStart=/usr/bin/python3 $ROOT/scripts/camera-settings.py --env-file $ROOT/.env.host
EOF
  cat > "$UNIT_DIR/sentinel-camera-settings.timer" <<EOF
[Unit]
Description=Sync camera clocks every $INTERVAL minutes

[Timer]
OnBootSec=2min
OnUnitActiveSec=${INTERVAL}min
Persistent=true

[Install]
WantedBy=timers.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable --now sentinel-camera-settings.timer >/dev/null 2>&1 || true
fi

echo "== syncing Frigate admin password with secrets/admin_password.txt"
ADMIN_PW=$(cat secrets/admin_password.txt)
for _ in $(seq 1 30); do
  if "${COMPOSE[@]}" exec -T frigate python3 -c 'import urllib.request; urllib.request.urlopen("http://127.0.0.1:5000/api/config", timeout=2)' >/dev/null 2>&1; then break; fi
  sleep 2
done
"${COMPOSE[@]}" exec -T frigate python3 -c '
import json, sys, urllib.request
req = urllib.request.Request("http://127.0.0.1:5000/api/users/admin/password",
    data=json.dumps({"password": sys.argv[1]}).encode(),
    headers={"Content-Type": "application/json"}, method="PUT")
with urllib.request.urlopen(req, timeout=5) as r: print("frigate admin synced:", r.status)
' "$ADMIN_PW"

echo
echo "== done"
echo "dashboard: https://${HOST_ADDR:-sentinel.local}:${HTTPS_PORT:-8443}"
echo "admin password: $ROOT/secrets/admin_password.txt (TOTP enrollment on first login)"
