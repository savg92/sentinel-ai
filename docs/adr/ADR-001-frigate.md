# ADR-001: Selection of Frigate as the Core NVR Engine

- **Status**: Accepted
- **Date**: 2026-08-02
- **Deciders**: Solo Developer / Project Maintainer (Sentinel AI is a single-developer project per `00-project-charter.md` §10 — there is no separate architecture team)

---

## 1. Context and Problem Statement

Building an open-source AI security platform requires handling complex RTSP stream decoding, HW-accelerated object detection (Coral TPU, OpenVINO, TensorRT), motion detection, video recording storage management, and streaming. Rebuilding an NVR engine from scratch would require massive developer effort and shift focus away from high-level event interpretation, behavioral analysis, and facial recognition — effort a solo developer cannot afford to spend on an already-solved problem.

---

## 2. Decision Drivers

- Avoid rebuilding solved, resource-intensive video ingestion pipelines.
- Maintain high stability across dozens of camera models and stream codecs.
- Leverage community-tested hardware acceleration (Google Coral, Intel iGPU, NVIDIA GPU).
- Maintain modularity where NVR functionality is decoupled from Sentinel AI logic.
- Explicitly avoid becoming "another Frigate, Shinobi, or Agent DVR" — a stated non-goal in `blueprint.md`.

---

## 3. Considered Options

1. **Option A**: Build a custom NVR engine using Node.js / C++ / OpenCV.
2. **Option B**: Integrate with Shinobi or Agent DVR.
3. **Option C**: Adopt **Frigate NVR** as the primary video ingestion and object detection backend.

### Why Options A and B Were Rejected
- **Option A (custom NVR)** was rejected outright: it directly contradicts the project's Extend Instead of Replace principle and would consume the majority of a solo developer's time re-solving RTSP decoding, hardware-accelerated inference, and codec compatibility — problems that have no product differentiation value for Sentinel AI's actual goal (event interpretation, not video ingestion).
- **Option B (Shinobi / Agent DVR)** was rejected because neither offers Frigate's combination of native MQTT event publication, mature hardware-accelerated object detection, and first-class `go2rtc` integration. Building on either would still require a comparable adapter layer with less community momentum behind the underlying project, and the blueprint's non-goals explicitly rule out effectively re-platforming onto them as a substitute NVR.

---

## 4. Decision Outcome

**Chosen Option**: **Option C (Frigate NVR)**.

### Positives
- Frigate is the gold standard for open-source home surveillance object detection.
- Excellent hardware acceleration support (Coral, NVDEC/NVENC, OpenVINO).
- Native MQTT event publication (`frigate/events`, `frigate/stats`) makes event consumption straightforward — directly consumed by the Event Ingest Engine per `02-srs.md` FR-EIS-01 and `03-architecture.md` §2.2.
- Built-in integration with `go2rtc` provides robust WebRTC/MSE low-latency video streaming, with MJPEG as a negotiated fallback.

### Negatives / Accepted Risks
- **External schema dependency**: Sentinel AI does not control Frigate's MQTT event payload schema. A breaking upstream change could disrupt ingestion; FR-EIS-01's schema validation exists specifically to fail loudly rather than silently on such a change, but this is a risk inherent to the dependency, not something fully eliminated.
- **Native face recognition is not guaranteed available or sufficient**: Frigate's face plugin is optional and its accuracy is not competitive with dedicated models on higher-end hardware. This risk is what motivates ADR-003's `IFaceProvider` abstraction — Frigate-native is the default driver precisely because it's low-overhead, not because it's assumed adequate for every tier.
- **Detection quality varies significantly by hardware**: what Frigate can accelerate (Coral TPU vs. OpenVINO vs. CPU-only) differs sharply across the Development/Budget/Recommended/Performance tiers. This dependency is a direct driver of ADR-005's hardware-profile and graceful-degradation system — it exists largely *because* Frigate's own performance envelope is hardware-dependent.
- System deployment depends on running a Frigate container alongside Sentinel AI services, including its own resource footprint (`shm_size`, optional TPU device access — see `08-deployment.md` §2).

---

## 5. Consequences

- Sentinel AI will **NOT** implement RTSP video stream decoding or frame-by-frame object detection in core backend services. It will ingest Frigate's MQTT event streams and concentrate custom development on behavior interpretation, facial recognition, rule automation, and user interface.
- **Recordings remain entirely Frigate's responsibility.** Sentinel AI never stores video files itself; `recording_bookmarks` (`05-data-model.md` §3.9) stores only a `frigate_recording_id` reference and metadata, never the media.
- **Frigate's own web UI is intentionally never exposed** in the deployed stack (`08-deployment.md` §2) — the Sentinel dashboard is the sole operator-facing surface, so users interact with one coherent UI rather than two overlapping ones.
- **go2rtc's stream ports are exposed directly on the LAN, bypassing the Traefik reverse proxy** (`08-deployment.md` §4), trading proxy-level consistency for the latency WebRTC/RTSP relaying through an HTTP proxy would otherwise cost.
- **Sentinel AI's zones and rules are modeled independently of any zone configuration inside Frigate itself** (`05-data-model.md` §3.2–3.3). Frigate's own zone concept (used for its motion/tracking logic) and Sentinel's zones (used for business-rule evaluation and threat scoring) are deliberately separate layers — this is not accidental duplication, but keeps Sentinel's business logic from being coupled to Frigate's internal configuration format.

---

## 6. Traceability

This decision underpins `02-srs.md` §2 (system constraints), `03-architecture.md` §2.1, `06-api-spec.md` §3 (MQTT topic scheme), `07-security.md` §4 (Frigate's UI excluded from the auth boundary), and `08-deployment.md` §2/§4. ADR-003 (face provider abstraction) and ADR-005 (hardware profiles) are both direct hedges against risks accepted in this ADR.
