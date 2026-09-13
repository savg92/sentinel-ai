import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

import pytest  # noqa: E402
from behavior import Track, TrackStore, analyze  # noqa: E402


def obs(t, x=0.5, y=0.5, zone="porch"):
    from behavior import Observation
    return Observation(t=t, cx=x, cy=y, zone=zone)


def test_loitering_long_dwell():
    tr = Track([obs(0), obs(60), obs(130, x=0.52)])
    assert analyze(tr) == ("loitering", 1.4, 130, 0)


def test_standing_still_short_of_loiter():
    tr = Track([obs(0), obs(20), obs(40, x=0.501, y=0.499)])
    behavior, mult, dwell, _ = analyze(tr)
    assert behavior == "standing" and mult == 1.2 and dwell == 40


def test_normal_motion():
    tr = Track([obs(0, x=0.1), obs(10, x=0.5), obs(20, x=0.9)])
    assert analyze(tr)[0] == "normal"


def test_repeated_crossing_zones():
    tr = Track([obs(0, zone="a"), obs(5, zone="b"), obs(10, zone="a"), obs(15, zone="b")])
    behavior, mult, _, crossings = analyze(tr)
    assert behavior == "repeated_crossing" and mult == 1.3 and crossings == 3


def test_loitering_wins_over_crossing():
    tr = Track([obs(0, zone="a"), obs(60, zone="b"), obs(130, zone="a")])
    assert analyze(tr)[0] == "loitering"


def test_empty_track_is_normal():
    assert analyze(Track([]))[0] == "normal"


def test_store_observe_and_prune():
    store = TrackStore()
    box = (0.4, 0.4, 0.2, 0.2)
    store.observe("e1", 0.0, box, "porch")
    store.observe("e1", 150.0, box, "porch")
    assert store.analyze_event("e1")[0] == "loitering"
    # Old observations fall out of the window.
    store.observe("e1", 900.0, box, "porch")
    behavior, _, dwell, _ = store.analyze_event("e1")
    assert dwell < 150
    assert store.analyze_event("missing") == ("normal", 1.0, 0, 0)


def test_endpoint_wiring(monkeypatch):
    from fastapi.testclient import TestClient
    from main import app
    monkeypatch.setenv("AI_SERVICE_TOKEN", "test-token")
    client = TestClient(app)
    headers = {"X-AI-Token": "test-token"}
    box = [0.4, 0.4, 0.2, 0.2]
    now = time.time()
    r = client.post("/behavior/analyze", json={"event_id": "evt-test", "box": box, "zone": "porch", "timestamp": now - 150, "object_type": "person"}, headers=headers)
    assert r.status_code == 200
    r = client.post("/behavior/analyze", json={"event_id": "evt-test", "box": box, "zone": "porch", "timestamp": now, "object_type": "person"}, headers=headers)
    body = r.json()
    assert body["behavior"] == "loitering" and body["behavior_multiplier"] == 1.4
    # Scoring accepts the behavior flag end to end.
    s = client.post("/threat/score", json={"object_type": "person", "hour": 3, "zone_multiplier": 1.0, "behavior": "loitering", "identity_tier": "unknown"}, headers=headers)
    assert s.json()["threatScore"] == pytest.approx(40 * 1.5 * 1.4, rel=1e-3)
