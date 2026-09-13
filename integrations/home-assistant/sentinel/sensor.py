"""Per-camera threat-score sensors driven by sentinel/events/processed."""
from __future__ import annotations

import json

from homeassistant.components import mqtt
from homeassistant.components.sensor import SensorEntity
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import DOMAIN
from .topics import parse_processed, topic_processed, wants_site


async def async_setup_entry(hass: HomeAssistant, entry, async_add_entities: AddEntitiesCallback) -> None:
    data = hass.data.get(DOMAIN, {}).get(entry.entry_id, {})
    cameras = data.get("cameras", [])
    site_id = data.get("site_id", "default")
    async_add_entities([ThreatSensor(camera, site_id) for camera in cameras])


class ThreatSensor(SensorEntity):
    _attr_native_unit_of_measurement = "score"
    _attr_suggested_display_precision = 0

    def __init__(self, camera_id: str, site_id: str) -> None:
        self._camera_id = camera_id
        self._site_id = site_id
        self._attr_unique_id = f"sentinel_{camera_id}_threat"
        self._attr_name = f"Sentinel {camera_id} threat"
        self._attr_native_value = 0
        self._attrs: dict = {}

    @property
    def extra_state_attributes(self) -> dict:
        return self._attrs

    async def async_added_to_hass(self) -> None:
        @callback
        def on_message(msg) -> None:
            try:
                raw = json.loads(msg.payload)
            except ValueError:
                return
            if not wants_site(raw, self._site_id):
                return
            parsed = parse_processed(raw)
            if parsed is None or parsed["camera_id"] != self._camera_id:
                return
            self._attr_native_value = parsed["threat_score"]
            self._attrs = {k: v for k, v in parsed.items() if k != "threat_score"}
            self.async_write_ha_state()

        await mqtt.async_subscribe(self.hass, topic_processed(self._site_id), on_message)
