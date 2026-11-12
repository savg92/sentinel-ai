"""FastAPI entry — behavior analysis (M2) + faces + scoring."""
from __future__ import annotations

import hmac
import os
import time
from typing import List, Optional

from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from starlette.middleware.base import BaseHTTPMiddleware

from behavior import STORE
from providers import FaceDetectionResult, provider_for_profile
from scoring import score_threat


def _face_thumbnail(data: bytes, box: tuple[float, float, float, float]) -> str:
    """Crop the detected face (with padding) and return base64 JPEG.

    The operator needs to see *who* was recognised, not a full camera frame;
    a crop also keeps the review queue light. Empty string on any failure —
    a thumbnail is a convenience, never a reason to fail extraction.
    """
    try:
        import base64

        import cv2
        import numpy as np

        img = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            return ""
        h, w = img.shape[:2]
        x, y, bw, bh = box
        pad = 0.25
        x0 = max(0, int((x - bw * pad) * w))
        y0 = max(0, int((y - bh * pad) * h))
        x1 = min(w, int((x + bw * (1 + pad)) * w))
        y1 = min(h, int((y + bh * (1 + pad)) * h))
        if x1 <= x0 or y1 <= y0:
            return ""
        crop = img[y0:y1, x0:x1]
        # Cap the stored crop: enough detail to recognise, small on disk.
        scale = min(1.0, 256 / max(crop.shape[:2]))
        if scale < 1.0:
            crop = cv2.resize(crop, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        ok, jpg = cv2.imencode(".jpg", crop, [int(cv2.IMWRITE_JPEG_QUALITY), 85])
        if not ok:
            return ""
        return base64.b64encode(jpg.tobytes()).decode("ascii")
    except Exception:  # noqa: BLE001 — never break recognition over a thumbnail
        return ""

app = FastAPI(title="sentinel-ai-service", version="0.1.0")
PROFILE = os.getenv("HARDWARE_PROFILE", "development")
FACE_OVERRIDE = os.getenv("FACE_PROVIDER", "")


def service_token() -> str:
    """Read AI_SERVICE_TOKEN honoring Docker _FILE secrets like the backend."""
    path = os.getenv("AI_SERVICE_TOKEN_FILE", "")
    if path:
        try:
            with open(path, encoding="utf-8") as fh:
                return fh.read().strip()
        except OSError:
            return ""
    return os.getenv("AI_SERVICE_TOKEN", "")


class ServiceTokenMiddleware(BaseHTTPMiddleware):
    """Shared-secret gate: only the backend may call inference routes.

    The token travels as X-AI-Token; /health stays open so orchestrators and
    the backend health check never need the secret. Constant-time compare.
    """

    async def dispatch(self, request: Request, call_next):
        if request.url.path != "/health":
            expected = service_token()
            presented = request.headers.get("x-ai-token", "")
            if not expected or not hmac.compare_digest(presented, expected):
                return JSONResponse(status_code=401, content={"detail": "invalid service token"})
        return await call_next(request)


app.add_middleware(ServiceTokenMiddleware)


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
    results: list[FaceDetectionResult] = await provider.extract_embeddings(data)
    return {
        "provider": provider.name,
        "faces": [
            {
                "boundingBox": list(r.bounding_box),
                "confidence": r.confidence,
                "embedding": r.embedding,
                "qualityScore": r.quality_score,
                "thumbnail": _face_thumbnail(data, r.bounding_box),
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
