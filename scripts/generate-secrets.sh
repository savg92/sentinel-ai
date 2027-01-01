#!/usr/bin/env bash
# Generate all required secrets per docs/08-deployment.md §3.
# The stack will not start without these. Idempotent: never overwrites existing files.
set -euo pipefail
mkdir -p secrets
if [ ! -f .env ] && [ -f .env.example ]; then
  cp .env.example .env
  echo "wrote .env (from .env.example)"
fi

gen() { # $1 = file, $2... = command to fill it
  local file="$1"; shift
  if [ -f "$file" ]; then echo "keep $file"; else "$@" > "$file"; echo "wrote $file"; fi
}

gen secrets/db_password.txt openssl rand -hex 32
gen secrets/admin_password.txt openssl rand -base64 24
gen secrets/redis_password.txt openssl rand -hex 32
gen secrets/channel_config_key.txt openssl rand -hex 32
gen secrets/ai_service_token.txt openssl rand -hex 32
gen secrets/db_app_password.txt openssl rand -hex 32
if [ ! -f secrets/database_url_app.txt ]; then
  echo "postgres://sentinel_api:$(cat secrets/db_app_password.txt)@postgres:5432/sentinel_ai" > secrets/database_url_app.txt
  echo "wrote secrets/database_url_app.txt (restricted role; enable via backend/prisma/restricted-role.sql)"
fi
if [ ! -f secrets/database_url.txt ]; then
  echo "postgres://sentinel:$(cat secrets/db_password.txt)@postgres:5432/sentinel_ai" > secrets/database_url.txt
  echo "wrote secrets/database_url.txt"
fi
if [ ! -f secrets/redis_url.txt ]; then
  echo "redis://:$(cat secrets/redis_password.txt)@redis:6379" > secrets/redis_url.txt
  echo "wrote secrets/redis_url.txt"
fi
if [ ! -f secrets/mqtt_url.txt ]; then
  echo "mqtt://sentinel:$(openssl rand -hex 18)@mosquitto:1883" > secrets/mqtt_url.txt
  echo "wrote secrets/mqtt_url.txt"
fi
if [ ! -f config/mosquitto/passwd ]; then
  if command -v mosquitto_passwd >/dev/null 2>&1; then
    PASSWD_LINE=$(grep -o 'mqtt://sentinel:[^@]*' secrets/mqtt_url.txt | cut -d: -f3)
    mosquitto_passwd -c -b config/mosquitto/passwd sentinel "$PASSWD_LINE"
    echo "wrote config/mosquitto/passwd (service account)"
  else
    echo "WARN: mosquitto-clients not installed — create config/mosquitto/passwd with: mosquitto_passwd -c -b config/mosquitto/passwd sentinel <password-from-secrets/mqtt_url.txt>"
  fi
fi
gen secrets/frigate_mqtt_password.txt openssl rand -hex 18
if [ -f config/mosquitto/passwd ] && command -v mosquitto_passwd >/dev/null 2>&1; then
  if ! grep -q '^frigate:' config/mosquitto/passwd; then
    mosquitto_passwd -b config/mosquitto/passwd frigate "$(cat secrets/frigate_mqtt_password.txt)"
    echo "added frigate MQTT user (frigate/# readwrite only)"
  else
    echo "keep frigate MQTT user"
  fi
fi
# ~/.env is gitignored; compose reads it automatically so no manual export is
# needed before `docker compose up -d`.
if [ -f .env ] && ! grep -q '^FRIGATE_MQTT_PASSWORD=' .env; then
  printf 'FRIGATE_MQTT_PASSWORD=%s\n' "$(cat secrets/frigate_mqtt_password.txt)" >> .env
  echo "added FRIGATE_MQTT_PASSWORD to .env"
fi
if [ ! -f secrets/jwt_private_key.pem ]; then
  openssl genrsa -out secrets/jwt_private_key.pem 2048
  openssl rsa -in secrets/jwt_private_key.pem -pubout -out secrets/jwt_public_key.pem
  echo "wrote jwt keypair"
fi
touch secrets/telegram_bot_token.txt secrets/smtp_credentials.txt secrets/grafana_admin_password.txt
if [ ! -s secrets/grafana_admin_password.txt ]; then openssl rand -base64 24 > secrets/grafana_admin_password.txt; fi

# Local TLS: a private local CA signs the entry-point leaf so client devices
# can trust it once (instead of an untrusted self-signed cert). The leaf is
# valid for <398 days (Apple/Safari limit) and its SAN includes HOST_ADDR.
mkdir -p config/traefik/certs
CA_KEY=config/traefik/certs/local-ca.key
CA_CRT=config/traefik/certs/local-ca.crt
LEAF_KEY=config/traefik/certs/sentinel.local.key
LEAF_CRT=config/traefik/certs/sentinel.local.crt
HOST_ADDR="${HOST_ADDR:-}"
if [ -z "$HOST_ADDR" ] && [ -f .env.host ]; then
  HOST_ADDR=$(sed -n 's/^HOST_ADDR=//p' .env.host | tail -n1 | tr -d "\"' ")
fi
HOST_ADDR="${HOST_ADDR:-sentinel.local}"
EXTRA_ADDRS="$HOST_ADDR ${HOST_EXTRA_ADDRS:-}"
# Include every local IPv4 (LAN, Tailscale/VPN, etc.) so the dashboard works
# over any interface the server is reachable on, without per-host edits.
if command -v hostname >/dev/null 2>&1; then
  EXTRA_ADDRS="$EXTRA_ADDRS $(hostname -I 2>/dev/null || true)"
elif command -v ip >/dev/null 2>&1; then
  EXTRA_ADDRS="$EXTRA_ADDRS $(ip -4 -br addr 2>/dev/null | tr '/' ' ' | awk '$1 ~ /^[0-9]+\./ {print $2}')"
fi
SAN="DNS:sentinel.local,DNS:traefik.sentinel.local,DNS:localhost,IP:127.0.0.1"
for addr in $(printf '%s' "$EXTRA_ADDRS" | tr ',' ' '); do
  case "$addr" in
    ''|localhost|sentinel.local|127.0.0.1) ;;
    *:*) ;; # skip IPv6 link/tailscale addresses
    *[!0-9.]*) SAN="$SAN,DNS:$addr" ;;
    *) SAN="$SAN,IP:$addr" ;;
  esac
done
# Deduplicate SAN entries while preserving order.
SAN=$(printf '%s' "$SAN" | tr ',' '\n' | awk '!seen[$0]++' | paste -sd, -)
if [ ! -s "$CA_KEY" ] || [ ! -s "$CA_CRT" ]; then
  openssl req -x509 -newkey rsa:3072 -sha256 -days 3650 -nodes \
    -keyout "$CA_KEY" -out "$CA_CRT" -subj "/CN=Sentinel AI Local CA" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" >/dev/null 2>&1
  echo "wrote $CA_CRT (trust this CA on client devices to remove TLS warnings)"
fi
REGEN_LEAF=0
if [ ! -s "$LEAF_CRT" ] || [ ! -s "$LEAF_KEY" ] \
   || ! openssl verify -CAfile "$CA_CRT" "$LEAF_CRT" >/dev/null 2>&1; then
  REGEN_LEAF=1
else
  CUR_SAN=$(openssl x509 -in "$LEAF_CRT" -noout -ext subjectAltName 2>/dev/null | tr '\n' ',')
  for entry in $(printf '%s' "$SAN" | tr ',' '\n'); do
    val=${entry#*:}
    case "$val" in
      sentinel.local|traefik.sentinel.local|localhost|127.0.0.1) ;;
      *) printf '%s' "$CUR_SAN" | grep -qF "$val" || REGEN_LEAF=1 ;;
    esac
  done
fi
if [ "$REGEN_LEAF" -eq 1 ]; then
  tmpdir=$(mktemp -d)
  openssl req -new -newkey rsa:2048 -nodes -keyout "$LEAF_KEY" \
    -out "$tmpdir/leaf.csr" -subj "/CN=sentinel.local" >/dev/null 2>&1
  cat > "$tmpdir/ext.cnf" <<EOF
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=$SAN
EOF
  openssl x509 -req -in "$tmpdir/leaf.csr" -CA "$CA_CRT" -CAkey "$CA_KEY" \
    -CAcreateserial -out "$tmpdir/leaf.crt" -days 397 -sha256 \
    -extfile "$tmpdir/ext.cnf" >/dev/null 2>&1
  cat "$tmpdir/leaf.crt" "$CA_CRT" > "$LEAF_CRT"
  rm -rf "$tmpdir"
  echo "wrote $LEAF_CRT (signed by local CA; SAN=$SAN)"
fi
chmod 600 "$CA_KEY" "$LEAF_KEY"
chmod 644 "$CA_CRT" "$LEAF_CRT"

# Traefik dashboard basic-auth (the dashboard router references this file).
mkdir -p config/traefik/dynamic
if [ ! -f secrets/traefik_dashboard_password.txt ]; then
  openssl rand -base64 24 > secrets/traefik_dashboard_password.txt
  echo "wrote secrets/traefik_dashboard_password.txt"
fi
if [ ! -f config/traefik/dynamic/traefik-users.htpasswd ] && command -v htpasswd >/dev/null 2>&1; then
  htpasswd -nbB admin "$(cat secrets/traefik_dashboard_password.txt)" > config/traefik/dynamic/traefik-users.htpasswd
  echo "wrote config/traefik/dynamic/traefik-users.htpasswd"
fi

chmod 600 secrets/*
echo "done — configure optional Telegram/SMTP tokens during onboarding (FR-NFS-04: notifications never gate core functionality)."
