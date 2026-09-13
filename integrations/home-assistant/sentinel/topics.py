"""Pure MQTT topic/payload parsing for the Sentinel HA integration.

Kept free of `homeassistant` imports so it runs under plain pytest.
Topic scheme mirrors docs/06-api-spec.md §3 (sentinel/<site>/* rows):
every frame carries its owning site in both topic namespace and payload.
"""
from __future__ import annotations

DEFAULT_SITE = "default"


def site_prefix(site_id: str | None) -> str:
    return f"sentinel/{site_id or DEFAULT_SITE}"


def topic_processed(site_id: str | None) -> str:
    return f"{site_prefix(site_id)}/events/processed"


def topic_rule_matched(site_id: str | None) -> str:
    return f"{site_prefix(site_id)}/events/rule_matched"


def topic_face_recognized(site_id: str | None) -> str:
    return f"{site_prefix(site_id)}/events/face_recognized"


def topic_notification_sent(site_id: str | None) -> str:
    return f"{site_prefix(site_id)}/events/notification_sent"


def topic_alerts(site_id: str | None) -> str:
    return f"{site_prefix(site_id)}/alerts/+"

HA_EVENT_RULE_MATCHED = "sentinel_rule_matched"
HA_EVENT_FACE_RECOGNIZED = "sentinel_face_recognized"
HA_EVENT_NOTIFICATION_SENT = "sentinel_notification_sent"


def _str(payload: dict, *keys: str, default: str = "") -> str:
    for key in keys:
        value = payload.get(key)
        if isinstance(value, str) and value:
            return value
    return default


def site_of(payload: dict) -> str:
    """Owning site of a frame (payload stamp; topic namespace is authoritative)."""
    if not isinstance(payload, dict):
        return DEFAULT_SITE
    return _str(payload, "siteId", "site_id", default=DEFAULT_SITE)


def wants_site(payload: dict, site_id: str | None) -> bool:
    """True when a frame belongs to this integration instance's site."""
    want = site_id or DEFAULT_SITE
    return site_of(payload) == want


def parse_processed(payload: dict) -> dict | None:
    """sentinel/events/processed → threat-score sensor update. Returns None when unusable."""
    if not isinstance(payload, dict):
        return None
    camera_id = _str(payload, "cameraId", "camera_id")
    if not camera_id:
        return None
    try:
        score = int(payload.get("threatScore", payload.get("threat_score", 0)))
    except (TypeError, ValueError):
        return None
    return {
        "camera_id": camera_id,
        "event_id": _str(payload, "eventId", "event_id"),
        "object_type": _str(payload, "objectType", "object_type", default="unknown"),
        "threat_score": max(0, min(100, score)),
        "has_snapshot": bool(payload.get("hasSnapshot", payload.get("has_snapshot", False))),
    }


def parse_rule_matched(payload: dict) -> dict | None:
    if not isinstance(payload, dict):
        return None
    event_id = _str(payload, "eventId", "event_id")
    rule_id = _str(payload, "ruleId", "rule_id")
    if not event_id or not rule_id:
        return None
    return {"event_id": event_id, "rule_id": rule_id, "threat_score": payload.get("threatScore", payload.get("threat_score", 0))}


def parse_face_recognized(payload: dict) -> dict | None:
    if not isinstance(payload, dict):
        return None
    event_id = _str(payload, "eventId", "event_id")
    if not event_id:
        return None
    return {"event_id": event_id, "profile_id": payload.get("profileId", payload.get("profile_id"))}


def parse_notification_sent(payload: dict) -> dict | None:
    if not isinstance(payload, dict):
        return None
    event_id = _str(payload, "eventId", "event_id")
    channel = _str(payload, "channel")
    if not event_id or not channel:
        return None
    return {"event_id": event_id, "channel": channel, "status": _str(payload, "status", default="sent")}


def parse_alert(payload: dict) -> dict | None:
    """sentinel/alerts/<camera> (M4 mqtt channel) → binary alert update."""
    parsed = parse_processed(payload)
    if parsed is None:
        return None
    score = int(payload.get("score", parsed["threat_score"]))
    return {**parsed, "threat_score": score, "is_alert": score >= 70}
