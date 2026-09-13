#!/usr/bin/env bash
# Provision a per-site MQTT edge credential confined by broker ACL pattern
# to sentinel/<site-id>/# (06-api-spec §3). Usage: ./scripts/mqtt-add-site-user.sh <site-id>
# Requires: mosquitto-clients (mosquitto_passwd). Idempotent per site.
set -euo pipefail
SITE_ID="${1:?usage: mqtt-add-site-user.sh <site-id}"
# The broker username IS the site id: the acl.conf pattern rule confines
# user <site-id> to sentinel/<site-id>/# at the broker (06-api-spec §3).
USER="$SITE_ID"
PASS_FILE="secrets/mqtt_site_password_$(echo "$SITE_ID" | tr -c 'a-zA-Z0-9' '_').txt"
mkdir -p secrets
if [ ! -f "$PASS_FILE" ]; then
  openssl rand -hex 18 > "$PASS_FILE"
  echo "wrote $PASS_FILE"
else
  echo "keep $PASS_FILE"
fi
if ! command -v mosquitto_passwd >/dev/null 2>&1; then
  echo "WARN: mosquitto-clients not installed — run on the Docker host:"
  echo "  mosquitto_passwd -b config/mosquitto/passwd \"$USER\" \"\$(cat $PASS_FILE)\""
  exit 0
fi
if [ ! -f config/mosquitto/passwd ]; then
  echo "ERROR: config/mosquitto/passwd missing — run scripts/generate-secrets.sh first"
  exit 1
fi
mosquitto_passwd -b config/mosquitto/passwd "$USER" "$(cat "$PASS_FILE")"
chmod 600 config/mosquitto/passwd "$PASS_FILE"
echo "provisioned MQTT user $USER confined to sentinel/$USER/#"
