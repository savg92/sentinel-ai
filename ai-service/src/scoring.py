"""Threat scoring engine — docs/04-ai-design.md §3 (exact formula).

S_threat = min(100, B_obj * M_time * M_zone * M_behavior * F_identity)
All factors multiplicative; score well-defined and non-negative for any input.
Breakdown dict is stored per event for auditability (05-data-model.md).
"""
from __future__ import annotations

BASE_SCORES = {"person": 40.0, "car": 20.0, "dog": 5.0, "cat": 5.0}
IDENTITY_FACTORS = {"family": 0.1, "friend": 0.4, "service": 0.4, "visitor": 0.4, "unknown": 1.0}
BEHAVIOR_MULTIPLIERS = {
    "loitering": 1.4,
    "repeated_crossing": 1.3,
    "standing": 1.2,
    "normal": 1.0,
}


def time_multiplier(hour: int) -> float:
    """Night 22-06 = 1.5, Evening 18-22 = 1.2, Day = 1.0."""
    if hour >= 22 or hour < 6:
        return 1.5
    if hour >= 18:
        return 1.2
    return 1.0


def score_threat(
    object_type: str,
    hour: int,
    zone_multiplier: float = 1.0,
    behavior: str = "normal",
    identity_tier: str = "unknown",
) -> tuple[float, dict]:
    b_obj = BASE_SCORES.get(object_type, 10.0)
    m_time = time_multiplier(hour)
    m_zone = max(0.0, zone_multiplier)
    m_behavior = BEHAVIOR_MULTIPLIERS.get(behavior, 1.0)
    f_identity = IDENTITY_FACTORS.get(identity_tier, 1.0)
    raw = b_obj * m_time * m_zone * m_behavior * f_identity
    score = min(100.0, max(0.0, raw))
    breakdown = {
        "B_obj": b_obj,
        "M_time": m_time,
        "M_zone": m_zone,
        "M_behavior": m_behavior,
        "F_identity": f_identity,
        "raw": raw,
    }
    return score, breakdown
