"""Per-camera alert binary sensors driven by sentinel/alerts/+ (M4 mqtt channel)."""
from __future__ import annotations

import json

from homeassistant.components import mqtt
from homeassistant.components.binary_sensor import BinarySensorDeviceClass, BinarySensorEntity
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.util import dt as dt_util

from . import DOMAIN
from .topics import TOPIC_ALERTS, parse_alert


async def async_setup_entry(hass: HomeAssistant, entry, async_add_entities: AddEntitiesCallback) -> None:
    cameras = hass.data.get(DOMAIN, {}).get(entry.entry_id, {}).get("cameras", [])
    async_add_entities([AlertBinarySensor(camera) for camera in cameras])


class AlertBinarySensor(BinarySensorEntity):
    _attr_device_class = BinarySensorDeviceClass.MOTION

    def __init__(self, camera_id: str) -> None:
        self._camera_id = camera_id
        self._attr_unique_id = f"sentinel_{camera_id}_alert"
        self._attr_name = f"Sentinel {camera_id} alert"
        self._attr_is_on = False
        self._last_on: str | None = None

    @property
    def extra_state_attributes(self) -> dict:
        return {"last_alert": self._last_on} if self._last_on else {}

    async def async_added_to_hass(self) -> None:
        @callback
        def on_message(msg) -> None:
            try:
                parsed = parse_alert(json.loads(msg.payload))
            except ValueError:
                return
            if parsed is None or parsed["camera_id"] != self._camera_id:
                return
            self._attr_is_on = parsed["is_alert"]
            if parsed["is_alert"]:
                self._last_on = dt_util.utcnow().isoformat()
            self.async_write_ha_state()

        await mqtt.async_subscribe(self.hass, TOPIC_ALERTS, on_message)
