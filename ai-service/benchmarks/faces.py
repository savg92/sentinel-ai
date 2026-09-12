"""Face matching benchmark — 09-testing.md §2.4, 04-ai-design.md §5.

Measures the 512-d descriptor matcher (faces_cv) on synthetic identities
under brightness/blur/noise/translation perturbations: genuine-accept rate
(same identity, perturbed) and impostor-accept rate (different identities)
across candidate thresholds, then reports the threshold maximizing accuracy.

  python3 benchmarks/faces.py              # evaluate + rewrite faces_baseline.json
  python3 benchmarks/faces.py --check      # evaluate + fail on regression

This covers the MATCHING layer deterministically. Provider detection accuracy
(Haar vs InsightFace across lighting/angle/distance) requires photographed
subjects — see the manual procedure at the bottom of this file.
"""
from __future__ import annotations

import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

import cv2  # noqa: E402
import numpy as np  # noqa: E402

from faces_cv import cosine, describe  # noqa: E402

BASELINE = os.path.join(os.path.dirname(__file__), "faces_baseline.json")
TARGET_ACCURACY = 0.95


def make_identity(rng: np.random.Generator, size: int = 128) -> np.ndarray:
    y, x = np.mgrid[0:size, 0:size].astype(np.float64)
    img = 0.5 + 0.3 * np.sin(x / 9 + rng.uniform(0, 6)) * np.cos(y / 11 + rng.uniform(0, 6))
    for _ in range(rng.integers(6, 12)):
        cx, cy = rng.uniform(10, size - 10, size=2)
        cv2.circle(img, (int(cx), int(cy)), int(rng.integers(3, 12)), float(rng.uniform(0, 1)), -1)
    return np.clip(img * 255, 0, 255).astype(np.uint8)


def perturb(rng: np.random.Generator, img: np.ndarray) -> np.ndarray:
    out = img.astype(np.float64)
    out *= rng.uniform(0.7, 1.3)  # brightness
    if rng.random() < 0.5:
        out = cv2.GaussianBlur(out, (0, 0), sigmaX=rng.uniform(0.5, 1.5))
    out += rng.normal(0, rng.uniform(2, 8), out.shape)  # noise
    dx, dy = rng.uniform(-3, 3, size=2)
    out = cv2.warpAffine(out, np.array([[1, 0, dx], [0, 1, dy]]), (out.shape[1], out.shape[0]))
    return np.clip(out, 0, 255).astype(np.uint8)


def emb(img: np.ndarray) -> list[float]:
    h, w = img.shape
    return describe(img, (0.0, 0.0, 1.0, 1.0))


def evaluate(seed: int = 7, identities: int = 20, probes: int = 5) -> dict:
    rng = np.random.default_rng(seed)
    gallery = [make_identity(rng) for _ in range(identities)]
    gallery_embs = [emb(g) for g in gallery]

    genuine: list[float] = []
    for i, g in enumerate(gallery):
        for _ in range(probes):
            genuine.append(cosine(gallery_embs[i], emb(perturb(rng, g))))

    impostor: list[float] = []
    for i in range(identities):
        for j in range(i + 1, identities):
            impostor.append(cosine(gallery_embs[i], gallery_embs[j]))

    best = {"threshold": 0.0, "accuracy": 0.0}
    for t in [round(x / 100, 2) for x in range(50, 100)]:
        gar = sum(1 for s in genuine if s >= t) / len(genuine)
        far = sum(1 for s in impostor if s >= t) / len(impostor)
        acc = (gar + (1 - far)) / 2
        if acc > best["accuracy"]:
            best = {"threshold": t, "accuracy": round(acc, 4)}
    return {
        "genuine": {"n": len(genuine), "min": round(min(genuine), 4), "mean": round(float(np.mean(genuine)), 4)},
        "impostor": {"n": len(impostor), "max": round(max(impostor), 4), "mean": round(float(np.mean(impostor)), 4)},
        "best_threshold": best["threshold"],
        "best_accuracy": best["accuracy"],
        "target_accuracy": TARGET_ACCURACY,
    }


MANUAL_PROCEDURE = """
Manual per-provider benchmark (Haar vs InsightFace, lighting/angle/distance):
photograph 5+ subjects × {front, 45°, profile} × {day, evening, night-IR}
× {2m, 5m, 10m}, enroll one front/day/2m shot each, run recognize over the
rest, and record rank-1 accuracy per provider in docs/04-ai-design.md §5.
""".strip()


def main() -> int:
    report = evaluate()
    print(json.dumps(report, indent=2))
    if "--check" in sys.argv:
        if os.path.exists(BASELINE):
            with open(BASELINE) as f:
                if json.load(f) != report:
                    print("REGRESSION: metrics differ from faces_baseline.json")
                    return 2
        if report["best_accuracy"] < TARGET_ACCURACY:
            print(f"THRESHOLD FAILURE: accuracy {report['best_accuracy']} < {TARGET_ACCURACY}")
            return 1
        print("OK: within target, matches baseline")
        return 0
    with open(BASELINE, "w") as f:
        json.dump(report, f, indent=2)
    print(f"baseline written to {BASELINE}")
    return 0 if report["best_accuracy"] >= TARGET_ACCURACY else 1


if __name__ == "__main__":
    print(MANUAL_PROCEDURE)
    raise SystemExit(main())
