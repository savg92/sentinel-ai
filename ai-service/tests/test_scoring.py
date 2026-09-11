import asyncio
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from providers import MockProvider  # noqa: E402
from scoring import score_threat, time_multiplier  # noqa: E402


def test_person_night_restricted_loitering_unknown_capped():
    s, b = score_threat("person", 3, 1.5, "loitering", "unknown")
    assert s == 100.0  # 40*1.5*1.5*1.4 = 126 -> capped
    assert b["B_obj"] == 40.0 and b["M_time"] == 1.5


def test_family_reduction():
    s, _ = score_threat("person", 12, 1.0, "normal", "family")
    assert s == 4.0  # 40*1.0*1.0*1.0*0.1


def test_car_day_perimeter():
    s, _ = score_threat("car", 12, 1.0, "normal", "unknown")
    assert s == 20.0


def test_time_bands():
    assert time_multiplier(23) == 1.5
    assert time_multiplier(3) == 1.5
    assert time_multiplier(19) == 1.2
    assert time_multiplier(12) == 1.0


def test_mock_provider_deterministic():
    p = MockProvider()

    async def go():
        a = await p.extract_embeddings(b"frame-bytes")
        b = await p.extract_embeddings(b"frame-bytes")
        assert a[0].embedding == b[0].embedding
        assert len(a[0].embedding) == 512
        assert await p.compare_embeddings(a[0].embedding, b[0].embedding) == __import__("pytest").approx(1.0)

    asyncio.run(go())
