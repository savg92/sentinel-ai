"""Config flow — UI setup asking for the watched camera ids (comma-separated)."""
from __future__ import annotations

import voluptuous as vol

from homeassistant import config_entries

from . import DOMAIN


class SentinelConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def async_step_user(self, user_input=None):
        errors: dict[str, str] = {}
        if user_input is not None:
            cameras = [c.strip() for c in user_input.get("cameras", "").split(",") if c.strip()]
            site_id = user_input.get("site_id", "default").strip() or "default"
            if not cameras:
                errors["cameras"] = "no_cameras"
            else:
                return self.async_create_entry(title="Sentinel AI", data={"cameras": cameras, "site_id": site_id})
        schema = vol.Schema({vol.Required("cameras", default=""): str, vol.Optional("site_id", default="default"): str})
        return self.async_show_form(step_id="user", data_schema=schema, errors=errors)
