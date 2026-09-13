"""Service-token gate: inference routes require X-AI-Token, /health stays open."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from fastapi.testclient import TestClient

import main


def make_client(token: str | None) -> TestClient:
    if token is None:
        os.environ.pop("AI_SERVICE_TOKEN", None)
    else:
        os.environ["AI_SERVICE_TOKEN"] = token
    return TestClient(main.app)


def test_health_open_without_token():
    client = make_client(None)
    assert client.get("/health").status_code == 200


def test_inference_rejects_missing_and_wrong_tokens():
    client = make_client("correct")
    assert client.post("/threat/score", json={}).status_code == 401
    assert client.post("/threat/score", json={}, headers={"X-AI-Token": "wrong"}).status_code == 401


def test_inference_accepts_correct_token():
    client = make_client("correct")
    res = client.post("/threat/score", json={}, headers={"X-AI-Token": "correct"})
    assert res.status_code == 200
    assert "threatScore" in res.json()
