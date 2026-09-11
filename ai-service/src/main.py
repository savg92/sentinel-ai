"""FastAPI entry — behavior analysis (M2) + faces + scoring."""
from __future__ import annotations

import os
import time
from typing import List, Optional

from fastapi import FastAPI, File, HTTPException, UploadFile
from pydantic import BaseModel

from behavior import STORE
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
    event_id: str = ""
    box: Optional[List[float]] = None  # [x, y, w, h] normalized 0-1
    zone: str = ""
    timestamp: Optional[float] = None
    # Legacy M0 fields: used only when no event_id/box track is supplied.
    dwell_seconds: int = 0
    crossing_count: int = 0


class BehaviorResponse(BaseModel):
    behavior: str = "normal"
    behavior_multiplier: float = 1.0
    dwell_seconds: int = 0
    crossing_count: int = 0


@app.post("/behavior/analyze", response_model=BehaviorResponse)
async def behavior_analyze(req: BehaviorRequest) -> BehaviorResponse:
    from behavior import CROSSING_THRESHOLD, LOITER_SECONDS, MULTIPLIERS, analyze

    if req.event_id and req.box and len(req.box) == 4:
        track = STORE.observe(req.event_id, req.timestamp or time.time(), (req.box[0], req.box[1], req.box[2], req.box[3]), req.zone)
        behavior, mult, dwell, crossings = analyze(track)
        return BehaviorResponse(behavior=behavior, behavior_multiplier=mult, dwell_seconds=dwell, crossing_count=crossings)
    if req.dwell_seconds >= LOITER_SECONDS:
        return BehaviorResponse(behavior="loitering", behavior_multiplier=MULTIPLIERS["loitering"], dwell_seconds=req.dwell_seconds, crossing_count=req.crossing_count)
    if req.crossing_count >= CROSSING_THRESHOLD:
        return BehaviorResponse(behavior="repeated_crossing", behavior_multiplier=MULTIPLIERS["repeated_crossing"], dwell_seconds=req.dwell_seconds, crossing_count=req.crossing_count)
    return BehaviorResponse(behavior="normal", behavior_multiplier=MULTIPLIERS["normal"], dwell_seconds=req.dwell_seconds, crossing_count=req.crossing_count)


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
