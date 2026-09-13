"""Sentinel AI Home Assistant integration — local_push over the existing MQTT bus.

Subscribes to the sentinel/events/* topics Sentinel already publishes
(docs/06-api-spec.md §3) and exposes per-camera threat sensors, alert
binary sensors, plus hass.bus events for automations. No cloud, no polling.
"""
from __future__ import annotations

import json
import logging

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback

from .topics import (
    HA_EVENT_FACE_RECOGNIZED,
    HA_EVENT_NOTIFICATION_SENT,
    HA_EVENT_RULE_MATCHED,
    parse_face_recognized,
    parse_notification_sent,
    parse_rule_matched,
    topic_face_recognized,
    topic_notification_sent,
    topic_rule_matched,
    wants_site,
)

_LOGGER = logging.getLogger(__name__)
DOMAIN = "sentinel"
PLATFORMS = ["sensor", "binary_sensor"]


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    data = entry.options.get("cameras", entry.data.get("cameras", []))
    site_id = entry.options.get("site_id", entry.data.get("site_id", "default"))
    hass.data.setdefault(DOMAIN, {})[entry.entry_id] = {"cameras": list(data), "site_id": site_id}

    async def forward(topic: str, parser, ha_event: str):
        from homeassistant.components import mqtt

        @callback
        def on_message(msg) -> None:
            try:
                raw = json.loads(msg.payload)
            except ValueError:
                _LOGGER.warning("sentinel: bad JSON on %s", topic)
                return
            if not wants_site(raw, site_id):
                return
            parsed = parser(raw)
            if parsed is None:
                return
            hass.bus.async_fire(ha_event, parsed)

        await mqtt.async_subscribe(hass, topic, on_message)

    await forward(topic_rule_matched(site_id), parse_rule_matched, HA_EVENT_RULE_MATCHED)
    await forward(topic_face_recognized(site_id), parse_face_recognized, HA_EVENT_FACE_RECOGNIZED)
    await forward(topic_notification_sent(site_id), parse_notification_sent, HA_EVENT_NOTIFICATION_SENT)

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if ok:
        hass.data.get(DOMAIN, {}).pop(entry.entry_id, None)
    return ok
