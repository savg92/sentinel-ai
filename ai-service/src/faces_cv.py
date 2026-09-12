"""Local face detection + descriptor extraction — no downloads required.

Detection uses the Haar frontal-face cascade bundled with OpenCV. Each
detection is converted to a 512-d L2-normalized grayscale descriptor
(16x32 crop) that the backend stores in pgvector and matches with cosine
distance — the same 512-d contract as the InsightFace driver, so providers
stay swappable (04-ai-design.md §4).
"""
from __future__ import annotations

import math
import os

import cv2
import numpy as np

DESCRIPTOR_DIM = 512
DESCRIPTOR_SHAPE = (32, 16)  # (height, width) -> 32*16 = 512
CASCADE_FILE = "haarcascade_frontalface_default.xml"

_cascade: cv2.CascadeClassifier | None = None


def _cascade_paths() -> list[str]:
    packaged = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "models", CASCADE_FILE)
    configured = os.path.join(os.getenv("MODELS_DIR") or os.getenv("MODEL_PATH", "/models"), CASCADE_FILE)
    return [configured, os.path.normpath(packaged), cv2.data.haarcascades + CASCADE_FILE]


def cascade() -> cv2.CascadeClassifier:
    global _cascade
    if _cascade is None:
        errors = []
        for path in _cascade_paths():
            candidate = cv2.CascadeClassifier(path)
            if not candidate.empty():
                _cascade = candidate
                return _cascade
            errors.append(path)
        raise RuntimeError(f"haar cascade not found (tried: {', '.join(errors)})")
    return _cascade


def decode(image_bytes: bytes) -> np.ndarray | None:
    arr = np.frombuffer(image_bytes, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    return img


def detect_faces(image_bytes: bytes) -> tuple[np.ndarray, list[dict]]:
    """Return (grayscale image, detections). Empty list = no usable face."""
    img = decode(image_bytes)
    if img is None:
        return np.zeros((0, 0), dtype=np.uint8), []
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    faces = cascade().detectMultiScale(gray, scaleFactor=1.1, minNeighbors=5, minSize=(48, 48))
    h, w = gray.shape
    out = []
    for x, y, fw, fh in faces:
        area_frac = (fw * fh) / max(1, w * h)
        out.append(
            {
                "box": [x / w, y / h, fw / w, fh / h],
                "confidence": 0.99,
                "quality": min(1.0, area_frac * 8),
            }
        )
    out.sort(key=lambda d: d["quality"], reverse=True)
    return gray, out


def describe(gray: np.ndarray, box: tuple[float, float, float, float]) -> list[float]:
    """512-d zero-mean L2-normalized descriptor for a normalized [x, y, w, h] box.

    Mean removal turns cosine similarity into pattern correlation, so separate
    identities separate instead of all collapsing onto the brightness axis.
    """
    h, w = gray.shape
    x, y, fw, fh = box
    x0, y0 = max(0, int(x * w)), max(0, int(y * h))
    x1, y1 = min(w, int((x + fw) * w)), min(h, int((y + fh) * h))
    crop = gray[y0:y1, x0:x1]
    if crop.size == 0:
        return [0.0] * DESCRIPTOR_DIM
    small = cv2.resize(crop, (DESCRIPTOR_SHAPE[1], DESCRIPTOR_SHAPE[0]), interpolation=cv2.INTER_AREA)
    vec = small.astype(np.float64).flatten() / 255.0
    vec = vec - vec.mean()
    norm = float(np.linalg.norm(vec)) or 1.0
    return (vec / norm).tolist()


def cosine(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0 or nb == 0:
        return 0.0
    return dot / (na * nb)
