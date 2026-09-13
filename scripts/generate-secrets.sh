#!/usr/bin/env bash
# Generate all required secrets per docs/08-deployment.md §3.
# The stack will not start without these. Idempotent: never overwrites existing files.
set -euo pipefail
mkdir -p secrets

gen() { # $1 = file, $2... = command to fill it
  local file="$1"; shift
  if [ -f "$file" ]; then echo "keep $file"; else "$@" > "$file"; echo "wrote $file"; fi
}

gen secrets/db_password.txt openssl rand -hex 32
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
echo "export FRIGATE_MQTT_PASSWORD for compose: export FRIGATE_MQTT_PASSWORD=\$(cat secrets/frigate_mqtt_password.txt)"
if [ ! -f secrets/jwt_private_key.pem ]; then
  openssl genrsa -out secrets/jwt_private_key.pem 2048
  openssl rsa -in secrets/jwt_private_key.pem -pubout -out secrets/jwt_public_key.pem
  echo "wrote jwt keypair"
fi
touch secrets/telegram_bot_token.txt secrets/smtp_credentials.txt secrets/grafana_admin_password.txt
if [ ! -s secrets/grafana_admin_password.txt ]; then openssl rand -base64 24 > secrets/grafana_admin_password.txt; fi
chmod 600 secrets/*
echo "done — configure optional Telegram/SMTP tokens during onboarding (FR-NFS-04: notifications never gate core functionality)."
