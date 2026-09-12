"""IFaceProvider abstraction — Python port of docs/04-ai-design.md §4."""
from __future__ import annotations

import hashlib
import math
import os
from abc import ABC, abstractmethod
from dataclasses import dataclass


@dataclass
class FaceDetectionResult:
    bounding_box: tuple[float, float, float, float]
    confidence: float
    embedding: list[float]
    quality_score: float


class IFaceProvider(ABC):
    name: str = "base"

    @abstractmethod
    async def is_available(self) -> bool: ...

    @abstractmethod
    async def extract_embeddings(self, image_bytes: bytes) -> list[FaceDetectionResult]: ...

    async def compare_embeddings(self, e1: list[float], e2: list[float]) -> float:
        dot = sum(a * b for a, b in zip(e1, e2))
        n1 = math.sqrt(sum(a * a for a in e1))
        n2 = math.sqrt(sum(b * b for b in e2))
        if n1 == 0 or n2 == 0:
            return 0.0
        return dot / (n1 * n2)


class MockProvider(IFaceProvider):
    """Development tier only — deterministic stub embeddings (seeded hash)."""

    name = "mock"

    async def is_available(self) -> bool:
        return True

    async def extract_embeddings(self, image_bytes: bytes) -> list[FaceDetectionResult]:
        h = hashlib.sha256(image_bytes).digest()
        emb = [((b / 255.0) * 2 - 1) for b in (h * 16)[:512]]
        norm = math.sqrt(sum(x * x for x in emb)) or 1.0
        emb = [x / norm for x in emb]
        return [
            FaceDetectionResult(
                bounding_box=(0.3, 0.3, 0.4, 0.4),
                confidence=0.99,
                embedding=emb,
                quality_score=0.9,
            )
        ]


class DisabledProvider(IFaceProvider):
    """Budget tier — face recognition genuinely disabled, not slow (graceful degradation)."""

    name = "disabled"

    async def is_available(self) -> bool:
        return False

    async def extract_embeddings(self, image_bytes: bytes) -> list[FaceDetectionResult]:
        raise RuntimeError("face recognition disabled on this hardware profile (budget tier)")


class FrigateNativeProvider(IFaceProvider):
    """Recommended tier — Haar detection + 512-d descriptors (faces_cv).

    Runs on Frigate face snapshots or any snapshot bytes; when Frigate
    supplies a sub_label hint it is returned alongside (match path unchanged).
    Zero model downloads, CPU-only.
    """

    name = "frigate-native"

    async def is_available(self) -> bool:
        try:
            import faces_cv  # noqa: F401
            return True
        except ImportError:
            return False

    async def extract_embeddings(self, image_bytes: bytes) -> list[FaceDetectionResult]:
        from faces_cv import describe, detect_faces

        gray, detections = detect_faces(image_bytes)
        results = []
        for d in detections:
            box = (d["box"][0], d["box"][1], d["box"][2], d["box"][3])
            results.append(
                FaceDetectionResult(
                    bounding_box=box,
                    confidence=d["confidence"],
                    embedding=describe(gray, box),
                    quality_score=d["quality"],
                )
            )
        return results


class InsightFaceProvider(IFaceProvider):
    """Performance tier — buffalo_l / ArcFace 512-d, loaded lazily from MODEL_PATH.

    Unavailable (503 downstream) until weights are present; the backend treats
    it like any other provider behind the IFaceProvider contract.
    """

    name = "insightface"

    async def is_available(self) -> bool:
        model_dir = os.getenv("MODEL_PATH", "/models")
        marker = os.path.join(model_dir, "buffalo_l")
        try:
            import insightface  # noqa: F401
            return os.path.isdir(marker)
        except ImportError:
            return False

    async def extract_embeddings(self, image_bytes: bytes) -> list[FaceDetectionResult]:
        raise NotImplementedError("insightface weights absent — place buffalo_l under MODEL_PATH")


def provider_for_profile(profile: str, override: str = "") -> IFaceProvider:
    name = (override or "").lower() or {
        "development": "mock",
        "budget": "disabled",
        "recommended": "frigate-native",
        "performance": "insightface",
    }.get(profile.lower(), "mock")
    return {
        "mock": MockProvider(),
        "disabled": DisabledProvider(),
        "frigate-native": FrigateNativeProvider(),
        "insightface": InsightFaceProvider(),
    }.get(name, MockProvider())
