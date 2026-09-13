import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "sentinel"))

from topics import (  # noqa: E402
    parse_alert,
    parse_face_recognized,
    parse_notification_sent,
    parse_processed,
    parse_rule_matched,
    site_prefix,
    topic_alerts,
    topic_processed,
    wants_site,
)


def test_processed_camel_and_snake_keys():
    assert parse_processed({"cameraId": "porch", "threatScore": 75, "eventId": "e1"})["threat_score"] == 75
    assert parse_processed({"camera_id": "porch", "threat_score": 120})["threat_score"] == 100  # clamped
    assert parse_processed({"threatScore": 10}) is None  # no camera
    assert parse_processed({"cameraId": "c", "threatScore": "bad"}) is None
    assert parse_processed("nope") is None


def test_rule_matched_requires_ids():
    assert parse_rule_matched({"eventId": "e", "ruleId": "r"})["rule_id"] == "r"
    assert parse_rule_matched({"eventId": "e"}) is None
    assert parse_rule_matched({}) is None


def test_face_and_notification_parsing():
    assert parse_face_recognized({"eventId": "e", "profileId": None})["event_id"] == "e"
    assert parse_face_recognized({}) is None
    parsed = parse_notification_sent({"eventId": "e", "channel": "telegram"})
    assert parsed == {"event_id": "e", "channel": "telegram", "status": "sent"}
    assert parse_notification_sent({"eventId": "e"}) is None


def test_alert_flags_threshold():
    assert parse_alert({"cameraId": "c", "objectType": "person", "score": 85})["is_alert"] is True
    assert parse_alert({"cameraId": "c", "objectType": "car", "score": 20})["is_alert"] is False
    assert parse_alert({"score": 90}) is None


def test_site_namespacing_and_filtering():
    assert site_prefix("site-a") == "sentinel/site-a"
    assert site_prefix(None) == "sentinel/default"
    assert topic_processed("site-a") == "sentinel/site-a/events/processed"
    assert topic_alerts(None) == "sentinel/default/alerts/+"
    assert wants_site({"siteId": "site-a"}, "site-a") is True
    assert wants_site({"siteId": "site-b"}, "site-a") is False
    assert wants_site({}, None) is True
    assert wants_site({}, "site-a") is False
