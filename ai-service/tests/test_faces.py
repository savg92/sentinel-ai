import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

import cv2  # noqa: E402
import numpy as np  # noqa: E402

from faces_cv import cosine, describe, detect_faces  # noqa: E402
from providers import provider_for_profile  # noqa: E402


def blank_png(w=320, h=240):
    img = np.full((h, w, 3), 128, dtype=np.uint8)
    return bytes(cv2.imencode(".png", img)[1])


def test_blank_image_has_no_faces():
    gray, detections = detect_faces(blank_png())
    assert gray.shape == (240, 320)
    assert detections == []


def test_describe_is_normalized_512d():
    gray = np.random.default_rng(7).integers(0, 255, size=(200, 200)).astype(np.uint8)
    emb = describe(gray, (0.25, 0.25, 0.5, 0.5))
    assert len(emb) == 512
    assert abs(sum(x * x for x in emb) - 1.0) < 1e-6
    assert describe(gray, (0.25, 0.25, 0.5, 0.5)) == emb  # deterministic


def test_cosine_separates_identities():
    left = np.zeros((200, 200), dtype=np.uint8)
    left[:, :100] = 255  # bright left half
    right = 255 - left  # bright right half
    a = describe(left, (0.0, 0.0, 1.0, 1.0))
    b = describe(right, (0.0, 0.0, 1.0, 1.0))
    assert cosine(a, a) == pytest.approx(1.0)
    assert cosine(a, b) < 0.5


def test_provider_availability_matrix():
    import asyncio

    async def go():
        assert await provider_for_profile("development", "").is_available() is True
        assert await provider_for_profile("budget", "").is_available() is False
        assert await provider_for_profile("recommended", "").is_available() is True  # haar, no downloads
        assert await provider_for_profile("performance", "").is_available() is False  # no buffalo_l weights

    asyncio.run(go())


def test_extract_endpoint_frigate_native_blank_image(monkeypatch):
    import importlib
    import main as main_module

    monkeypatch.setenv("FACE_PROVIDER", "frigate-native")
    monkeypatch.setenv("AI_SERVICE_TOKEN", "test-token")
    importlib.reload(main_module)
    try:
        from fastapi.testclient import TestClient
        client = TestClient(main_module.app)
        r = client.post("/faces/extract", files={"image": ("blank.png", blank_png(), "image/png")}, headers={"X-AI-Token": "test-token"})
        assert r.status_code == 200
        assert r.json()["provider"] == "frigate-native"
        assert r.json()["faces"] == []
    finally:
        monkeypatch.undo()
        importlib.reload(main_module)
