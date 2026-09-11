"""FastAPI entry — behavior stub (M0) + faces (mock dev-tier) + scoring."""
from __future__ import annotations

import os

from fastapi import FastAPI, File, HTTPException, UploadFile
from pydantic import BaseModel

from providers import provider_for_profile
from scoring import score_threat

app = FastAPI(title="sentinel-ai-service", version="0.1.0")
PROFILE = os.getenv("HARDWARE_PROFILE", "development")
FACE_OVERRIDE = os.getenv("FACE_PROVIDER", "")


@app.get("/health")
async def health() -> dict:
    provider = provider_for_profile(PROFILE, FACE_OVERRIDE)
    return {
        "profile": PROFILE,
        "provider": provider.name,
        "available": await provider.is_available(),
        "modelLoaded": provider.name in ("mock",),
    }


class BehaviorRequest(BaseModel):
    object_type: str = "person"
    dwell_seconds: int = 0
    crossing_count: int = 0
    zone: str = "perimeter"


class BehaviorResponse(BaseModel):
    behavior: str = "normal"
    behavior_multiplier: float = 1.0
    dwell_seconds: int = 0
    crossing_count: int = 0


@app.post("/behavior/analyze", response_model=BehaviorResponse)
async def behavior_analyze(req: BehaviorRequest) -> BehaviorResponse:
    # TODO(M2): real loitering/standing/crossing from bbox track history.
    return BehaviorResponse(
        behavior="normal",
        behavior_multiplier=1.0,
        dwell_seconds=req.dwell_seconds,
        crossing_count=req.crossing_count,
    )


@app.post("/faces/extract")
async def faces_extract(image: UploadFile = File(...)) -> dict:
    provider = provider_for_profile(PROFILE, FACE_OVERRIDE)
    if not await provider.is_available():
        raise HTTPException(status_code=503, detail=f"face provider '{provider.name}' unavailable on profile '{PROFILE}'")
    data = await image.read()
    results = await provider.extract_embeddings(data)
    return {
        "provider": provider.name,
        "faces": [
            {
                "boundingBox": list(r.bounding_box),
                "confidence": r.confidence,
                "embedding": r.embedding,
                "qualityScore": r.quality_score,
            }
            for r in results
        ],
    }


class ScoreRequest(BaseModel):
    object_type: str = "person"
    hour: int = 12
    zone_multiplier: float = 1.0
    behavior: str = "normal"
    identity_tier: str = "unknown"


@app.post("/threat/score")
async def threat_score(req: ScoreRequest) -> dict:
    score, breakdown = score_threat(
        req.object_type, req.hour, req.zone_multiplier, req.behavior, req.identity_tier
    )
    return {"threatScore": score, "breakdown": breakdown}
