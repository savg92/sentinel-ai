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


class FrigateNativeStubProvider(IFaceProvider):
    name = "frigate-native"  # TODO(M3): parse real Frigate face snapshots

    async def is_available(self) -> bool:
        return os.getenv("FRIGATE_URL", "") != ""

    async def extract_embeddings(self, image_bytes: bytes) -> list[FaceDetectionResult]:
        raise NotImplementedError("Frigate-native driver lands in M3")


class InsightFaceStubProvider(IFaceProvider):
    name = "insightface"  # TODO(M3): buffalo_l / ArcFace 512-d

    async def is_available(self) -> bool:
        return False

    async def extract_embeddings(self, image_bytes: bytes) -> list[FaceDetectionResult]:
        raise NotImplementedError("InsightFace driver lands in M3")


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
        "frigate-native": FrigateNativeStubProvider(),
        "insightface": InsightFaceStubProvider(),
    }.get(name, MockProvider())
