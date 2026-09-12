# Sentinel AI — Home Assistant integration (M4)

Local-push integration over the MQTT bus Sentinel already runs. No cloud, no polling.

## Install

1. Copy `sentinel/` to `<ha-config>/custom_components/sentinel/`.
2. Ensure the HA MQTT integration points at Sentinel's Mosquitto broker (same LAN).
3. Add via **Settings → Devices & Services → Add Integration → Sentinel AI**,
   entering watched camera ids (Frigate camera names, comma-separated).

## Entities (per camera)

| Entity | Source topic | Notes |
|---|---|---|
| `sensor.sentinel_<camera>_threat` | `sentinel/events/processed` | Latest threat score 0–100 + event attributes |
| `binary_sensor.sentinel_<camera>_alert` | `sentinel/alerts/+` | On when a notification-grade alert fires (M4 mqtt channel) |

## Bus events (for automations)

| HA event | Sentinel topic |
|---|---|
| `sentinel_rule_matched` | `sentinel/events/rule_matched` |
| `sentinel_face_recognized` | `sentinel/events/face_recognized` |
| `sentinel_notification_sent` | `sentinel/events/notification_sent` |

Example automation trigger:

```yaml
automation:
  - alias: "Porch alert lights"
    trigger:
      - platform: event
        event_type: sentinel_rule_matched
    condition:
      - condition: template
        value_template: "{{ trigger.event.data.threat_score | int >= 70 }}"
    action:
      - service: light.turn_on
        target:
          entity_id: light.porch
```

## Tests

`topics.py` is dependency-free and covered by `tests/test_topics.py`
(run `uv sync && uv run pytest tests/` from this directory). Platform modules
(`sensor.py`, `binary_sensor.py`, `__init__.py`) require a Home Assistant
runtime and are validated by import-shape review + live install testing.
