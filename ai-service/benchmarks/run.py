"""AI evaluation benchmark suite — 09-testing.md §2.4, roadmap M2.

Synthetic labeled track set exercising the behavior engine (behavior.py).
Reports per-class precision/recall plus false-positive/false-negative rates
against the shipped thresholds, and stores a baseline for regression tracking:

  python3 benchmarks/run.py            # evaluate + rewrite baseline.json
  python3 benchmarks/run.py --check    # evaluate + fail on regression vs baseline

Thresholds: loitering FP<5% FN<10%, standing FP<5%, repeated-crossing FP<10%.
Threat scoring has no ground truth — validated via user acceptance instead
(04-ai-design.md §5), so this suite covers behavior classification only.
"""
from __future__ import annotations

import json
import os
import random
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from behavior import Observation, Track, analyze  # noqa: E402

BASELINE = os.path.join(os.path.dirname(__file__), "baseline.json")

THRESHOLDS = {
    "loitering": {"fp": 0.05, "fn": 0.10},
    "standing": {"fp": 0.05, "fn": 0.10},
    "repeated_crossing": {"fp": 0.10, "fn": 0.10},
    "normal": {"fp": 0.05, "fn": 0.10},
}


def track(kind: str, rng: random.Random) -> Track:
    obs: list[Observation] = []
    if kind == "loitering":
        dwell = rng.uniform(130, 300)
        n = rng.randint(6, 15)
        for i in range(n):
            obs.append(Observation(t=i * dwell / n, cx=0.5 + rng.uniform(-0.02, 0.02), cy=0.5 + rng.uniform(-0.02, 0.02), zone="porch"))
    elif kind == "standing":
        dwell = rng.uniform(35, 100)
        n = rng.randint(4, 8)
        for i in range(n):
            obs.append(Observation(t=i * dwell / n, cx=0.5 + rng.uniform(-0.005, 0.005), cy=0.5 + rng.uniform(-0.005, 0.005), zone="porch"))
    elif kind == "repeated_crossing":
        zones = ["gate", "drive", "gate", "drive", "gate"][: rng.randint(4, 5)]
        for i, z in enumerate(zones):
            obs.append(Observation(t=i * rng.uniform(4, 10), cx=rng.random(), cy=rng.random(), zone=z))
    else:  # normal foot traffic: brief pass-throughs, deliveries, pets
        n = rng.randint(2, 4)
        for i in range(n):
            obs.append(Observation(t=i * rng.uniform(2, 8), cx=0.1 + 0.8 * i / n, cy=0.5 + rng.uniform(-0.1, 0.1), zone="walk"))
    return Track(obs)


def evaluate(seed: int = 42, per_class: int = 60) -> dict:
    rng = random.Random(seed)
    kinds = ["loitering", "standing", "repeated_crossing", "normal"]
    labels: list[str] = []
    preds: list[str] = []
    for kind in kinds:
        for _ in range(per_class):
            labels.append(kind)
            preds.append(analyze(track(kind, rng))[0])

    report: dict = {"n": len(labels), "classes": {}}
    for kind in kinds:
        tp = sum(1 for l, p in zip(labels, preds) if l == kind and p == kind)
        fp = sum(1 for l, p in zip(labels, preds) if l != kind and p == kind)
        fn = sum(1 for l, p in zip(labels, preds) if l == kind and p != kind)
        actual_neg = sum(1 for l in labels if l != kind)
        precision = tp / (tp + fp) if tp + fp else 1.0
        recall = tp / (tp + fn) if tp + fn else 1.0
        report["classes"][kind] = {
            "precision": round(precision, 4),
            "recall": round(recall, 4),
            "fp_rate": round(fp / actual_neg, 4),
            "fn_rate": round(fn / per_class, 4),
        }
    return report


def check_thresholds(report: dict) -> list[str]:
    failures = []
    for kind, limits in THRESHOLDS.items():
        got = report["classes"][kind]
        if got["fp_rate"] >= limits["fp"]:
            failures.append(f"{kind}: fp_rate {got['fp_rate']} >= {limits['fp']}")
        if got["fn_rate"] >= limits["fn"]:
            failures.append(f"{kind}: fn_rate {got['fn_rate']} >= {limits['fn']}")
    return failures


def main() -> int:
    report = evaluate()
    print(json.dumps(report, indent=2))
    failures = check_thresholds(report)
    if "--check" in sys.argv:
        if os.path.exists(BASELINE):
            with open(BASELINE) as f:
                baseline = json.load(f)
            if baseline != report:
                print("REGRESSION: metrics differ from baseline.json")
                return 2
        if failures:
            print("THRESHOLD FAILURES:", failures)
            return 1
        print("OK: within thresholds, matches baseline")
        return 0
    with open(BASELINE, "w") as f:
        json.dump(report, f, indent=2)
    print(f"baseline written to {BASELINE}")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
