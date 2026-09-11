"""Behavior analysis — docs/04-ai-design.md §2 step 3, FR-TAS-01..03.

Tracks bbox centroids per detection over time and flags:
- loitering (dwell >= LOITER_SECONDS),
- repeated_crossing (zone transitions >= CROSSING_THRESHOLD),
- standing (dwell >= STAND_SECONDS with near-zero displacement),
- normal motion otherwise.
Priority order above determines the single behavior multiplier.
"""
from __future__ import annotations

import math
import os
from dataclasses import dataclass, field


def _env_float(name: str, default: float) -> float:
    try:
        return float(os.getenv(name, str(default)))
    except ValueError:
        return default


LOITER_SECONDS = _env_float("LOITER_SECONDS", 120.0)
STAND_SECONDS = _env_float("STAND_SECONDS", 30.0)
STAND_MAX_DISP = _env_float("STAND_MAX_DISP", 0.05)
CROSSING_THRESHOLD = int(_env_float("CROSSING_THRESHOLD", 3))
TRACK_WINDOW_SECONDS = _env_float("TRACK_WINDOW_SECONDS", 600.0)

MULTIPLIERS = {
    "loitering": 1.4,
    "repeated_crossing": 1.3,
    "standing": 1.2,
    "normal": 1.0,
}


@dataclass
class Observation:
    t: float  # epoch seconds
    cx: float  # normalized centroid 0-1
    cy: float
    zone: str = ""


@dataclass
class Track:
    observations: list[Observation] = field(default_factory=list)

    @property
    def dwell_seconds(self) -> float:
        if len(self.observations) < 2:
            return 0.0
        return self.observations[-1].t - self.observations[0].t

    @property
    def displacement(self) -> float:
        if len(self.observations) < 2:
            return 0.0
        a, b = self.observations[0], self.observations[-1]
        return math.dist((a.cx, a.cy), (b.cx, b.cy))

    @property
    def crossing_count(self) -> int:
        n = 0
        for prev, cur in zip(self.observations, self.observations[1:]):
            if prev.zone != cur.zone and cur.zone:
                n += 1
        return n

    def prune(self, now: float) -> None:
        cutoff = now - TRACK_WINDOW_SECONDS
        self.observations = [o for o in self.observations if o.t >= cutoff]


def analyze(track: Track) -> tuple[str, float, int, int]:
    """Return (behavior, multiplier, dwell_seconds, crossing_count)."""
    dwell = track.dwell_seconds
    crossings = track.crossing_count
    if dwell >= LOITER_SECONDS:
        behavior = "loitering"
    elif crossings >= CROSSING_THRESHOLD:
        behavior = "repeated_crossing"
    elif dwell >= STAND_SECONDS and track.displacement < STAND_MAX_DISP:
        behavior = "standing"
    else:
        behavior = "normal"
    return behavior, MULTIPLIERS[behavior], int(dwell), crossings


class TrackStore:
    """Per-detection track history (single-replica in-memory; M2 scope)."""

    def __init__(self) -> None:
        self.tracks: dict[str, Track] = {}

    def observe(self, event_id: str, t: float, box: tuple[float, float, float, float], zone: str = "") -> Track:
        x, y, w, h = box
        track = self.tracks.setdefault(event_id, Track())
        track.observations.append(Observation(t=t, cx=x + w / 2, cy=y + h / 2, zone=zone))
        track.prune(t)
        return track

    def analyze_event(self, event_id: str) -> tuple[str, float, int, int]:
        track = self.tracks.get(event_id)
        if track is None:
            return "normal", MULTIPLIERS["normal"], 0, 0
        return analyze(track)

    def drop(self, event_id: str) -> None:
        self.tracks.pop(event_id, None)


STORE = TrackStore()
