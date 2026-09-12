"""Per-camera threat-score sensors driven by sentinel/events/processed."""
from __future__ import annotations

import json

from homeassistant.components import mqtt
from homeassistant.components.sensor import SensorEntity
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import DOMAIN
from .topics import TOPIC_PROCESSED, parse_processed


async def async_setup_entry(hass: HomeAssistant, entry, async_add_entities: AddEntitiesCallback) -> None:
    cameras = hass.data.get(DOMAIN, {}).get(entry.entry_id, {}).get("cameras", [])
    async_add_entities([ThreatSensor(camera) for camera in cameras])


class ThreatSensor(SensorEntity):
    _attr_native_unit_of_measurement = "score"
    _attr_suggested_display_precision = 0

    def __init__(self, camera_id: str) -> None:
        self._camera_id = camera_id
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
                parsed = parse_processed(json.loads(msg.payload))
            except ValueError:
                return
            if parsed is None or parsed["camera_id"] != self._camera_id:
                return
            self._attr_native_value = parsed["threat_score"]
            self._attrs = {k: v for k, v in parsed.items() if k != "threat_score"}
            self.async_write_ha_state()

        await mqtt.async_subscribe(self.hass, TOPIC_PROCESSED, on_message)
