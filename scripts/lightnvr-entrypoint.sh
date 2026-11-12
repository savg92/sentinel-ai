#!/bin/sh
# Runs inside the LightNVR image *after* its stock entrypoint has created the
# default /etc/lightnvr/lightnvr.ini, but immediately before /bin/start.sh.
# lightnvr.ini has no environment-variable expansion, so this wrapper rewrites
# the handful of keys Sentinel owns (web auth, MQTT, retention)
# idempotently on every boot. Everything else is left exactly as the operator
# saved it from the LightNVR UI.
set -eu

CONF=/etc/lightnvr/lightnvr.ini
ADMIN_USER=${LIGHTNVR_ADMIN_USERNAME:-admin}
ADMIN_PASS=${LIGHTNVR_ADMIN_PASSWORD:-admin}
MQTT_HOST=${LIGHTNVR_MQTT_HOST:-mosquitto}
MQTT_PORT=${LIGHTNVR_MQTT_PORT:-1883}
MQTT_USER=${LIGHTNVR_MQTT_USERNAME:-}
MQTT_PASS=${LIGHTNVR_MQTT_PASSWORD:-}
# Secrets go through the environment, not `awk -v`: -v escape processing
# would turn a backslash in a generated password into a different character.
export ADMIN_PASS MQTT_PASS
RETENTION=${LIGHTNVR_RETENTION_DAYS:-30}
LOG_LEVEL=${LIGHTNVR_LOG_LEVEL:-2}

if [ ! -f "$CONF" ]; then
  echo "lightnvr-entrypoint: $CONF was not created; starting with image defaults" >&2
  exec /bin/start.sh
fi

tmp=$(mktemp "$CONF.XXXXXX")
awk -v admin_user="$ADMIN_USER" \
    -v mqtt_host="$MQTT_HOST" \
    -v mqtt_port="$MQTT_PORT" \
    -v mqtt_user="$MQTT_USER" \
    -v retention="$RETENTION" \
    -v log_level="$LOG_LEVEL" '
BEGIN {
  sec = ""; seen_web = 0; seen_mqtt = 0
  admin_pass = ENVIRON["ADMIN_PASS"]
  mqtt_pass = ENVIRON["MQTT_PASS"]
}
/^[[:space:]]*\[/ {
  sec = $0
  gsub(/^[[:space:]]+|[[:space:]]+$/, "", sec)
  print
  if (sec == "[web]") {
    seen_web = 1
    print "auth_enabled = true"
    print "username = " admin_user
    print "password = " admin_pass
    next
  }
  if (sec == "[mqtt]") {
    seen_mqtt = 1
    print "enabled = true"
    print "broker_host = " mqtt_host
    print "broker_port = " mqtt_port
    if (mqtt_user != "") print "username = " mqtt_user
    if (mqtt_pass != "") print "password = " mqtt_pass
    print "client_id = lightnvr-sentinel"
    print "topic_prefix = lightnvr"
    print "tls_enabled = false"
    print "retain = false"
    next
  }
  if (sec == "[storage]") {
    print "retention_days = " retention
    print "mp4_retention_days = " retention
    next
  }
  if (sec == "[general]") {
    print "log_level = " log_level
    next
  }
  next
}
{
  key = $0
  sub(/^[[:space:]]*/, "", key)
  sub(/[[:space:]]*=.*/, "", key)
  sub(/[[:space:]]+$/, "", key)
  if (sec == "[web]" && (key == "auth_enabled" || key == "username" || key == "password")) next
  if (sec == "[mqtt]" && (key == "enabled" || key == "broker_host" || key == "broker_port" || key == "username" || key == "password" || key == "client_id" || key == "topic_prefix" || key == "tls_enabled" || key == "retain")) next
  if (sec == "[storage]" && (key == "retention_days" || key == "mp4_retention_days")) next
  if (sec == "[general]" && key == "log_level") next
  print
}
END {
  if (!seen_web) {
    print ""
    print "[web]"
    print "auth_enabled = true"
    print "username = " admin_user
    print "password = " admin_pass
  }
  if (!seen_mqtt) {
    print ""
    print "[mqtt]"
    print "enabled = true"
    print "broker_host = " mqtt_host
    print "broker_port = " mqtt_port
    if (mqtt_user != "") print "username = " mqtt_user
    if (mqtt_pass != "") print "password = " mqtt_pass
    print "client_id = lightnvr-sentinel"
    print "topic_prefix = lightnvr"
    print "tls_enabled = false"
    print "retain = false"
  }
}' "$CONF" > "$tmp"

chmod 600 "$tmp"
mv "$tmp" "$CONF"
echo "lightnvr-entrypoint: applied Sentinel settings (web auth, MQTT ${MQTT_HOST}:${MQTT_PORT}, ${RETENTION}d retention)"

exec /bin/start.sh
