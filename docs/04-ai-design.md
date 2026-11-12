# 04 - AI Pipeline & Behavior Analysis Design

## 1. Overview

Sentinel AI isolates machine learning complexity into an event-driven analysis pipeline. It decouples object detection (handled upstream by Frigate) from behavior interpretation, rule evaluation, threat scoring, and facial identity matching. The pipeline order below follows `blueprint.md`'s AI Pipeline and `03-architecture.md` §1.2: **Behavior → Face → Rule Engine → Threat Scoring → Notifications**.

---

## 2. Processing Pipeline Workflow

```mermaid
flowchart LR
    A["Frigate Detection<br/>(MQTT Event Payload)"] --> B["Durable Storage<br/>(PostgreSQL)"]
    B --> C["Behavioral Analysis<br/>(loitering, standing, crossings)"]
    C --> D["Facial Identity Extraction<br/>(IFaceProvider)"]
    D --> E["Rule Engine Evaluation<br/>(zone + object + time + conditions)"]
    E --> F["Threat Scoring Engine"]
    F -->|score above threshold| G["Notification Queue"]
    F --> H["Dashboard / Event Timeline"]
```

The full chain from MQTT receipt to threat score must complete in **< 200ms** (SRS NFR-PERF-01); each stage is implemented as a chained BullMQ job to keep this budget achievable without blocking ingestion of the next event.

### Pipeline Steps
1. **MQTT Event Receipt**: Incoming Frigate payload contains object type (`person`, `car`), bounding box coordinates `[x, y, w, h]`, confidence score, camera ID, and frame timestamp.
2. **Durable Ingestion**: Event stored immediately in PostgreSQL (only for durable event types — see `02-srs.md` FR-EIS-02).
3. **Behavioral Analysis**:
   - Bounding box track history retrieved to evaluate velocity and dwell time inside predefined polygon zones.
   - Dwell time $> T_{\text{loiter}}$ triggers a **Loitering Behavior** flag.
   - Repeated entry/exit within a rolling window triggers a **Crossings Behavior** flag.
4. **Facial Identity Extraction**:
   - Snapshot crop is sent to the active `IFaceProvider`.
   - Vector embedding (e.g. 512-d float array) is computed, gated by `qualityScore` — low-quality crops (poor angle, motion blur, insufficient resolution) are excluded from matching to avoid false identifications.
   - The provider also returns a padded JPEG of the detected face. The backend stores it beside the recognition (`face_recognitions.crop_path`) so the review queue shows *who* was seen and can promote that exact photo into a named profile in one step (no re-crop, no hunting in the full frame).
   - Cosine similarity search against registered faces in `pgvector` (HNSW index).
   - A positive match updates that identity's visitor history (first seen, last seen, visit count).
5. **Rule Engine Evaluation**:
   - User-defined rules (object type + zone + time window + conditions) are evaluated against the behavior and identity results from steps 3–4.
   - A matching rule emits a `RuleMatchedEvent` (durable) and feeds its zone/behavior context into threat scoring.
   - Rule definitions are database-backed configuration; no rule logic is hardcoded.
6. **Threat Scoring Engine**: Dynamic threat score calculated from the combined behavior, zone, time, and identity signals.

---

## 3. Threat Scoring Calculation Algorithm

Threat score $S_{\text{threat}}$ is computed as:

$$S_{\text{threat}} = \min\left(100,\ B_{\text{obj}} \times M_{\text{time}} \times M_{\text{zone}} \times M_{\text{behavior}} \times F_{\text{identity}}\right)$$

All factors are multiplicative, keeping identity, time, and zone as proportional risk adjustments rather than flat offsets — this also keeps the score well-defined and non-negative for any input combination.

### Matrix Factors

| Factor | Value Range | Description |
| :--- | :--- | :--- |
| **$B_{\text{obj}}$** (Base Score) | Person = 40, Car = 20, Dog/Cat = 5 | Base threat score derived from detected object class |
| **$M_{\text{time}}$** (Time Multiplier) | Night (22:00–06:00) = 1.5, Evening = 1.2, Day = 1.0 | Time-of-day risk modifier |
| **$M_{\text{zone}}$** (Zone Multiplier) | Restricted Porch = 1.5, Yard = 1.2, Perimeter = 1.0 | Security priority of designated polygon area |
| **$M_{\text{behavior}}$** (Behavior Multiplier) | Loitering = 1.4, Repeated Crossing = 1.3, Standing = 1.2, Normal Motion = 1.0 | Aggravating movement behaviors |
| **$F_{\text{identity}}$** (Identity Factor) | Recognized Family = 0.1, Known Visitor = 0.4, Unknown = 1.0 | Multiplicative reduction applied upon positive facial recognition |

> Note: earlier drafts of this document used a subtractive "Identity Discount." That approach is superseded — `02-srs.md` FR-TAS-04 and `01-prd.md` US-06 both define identity as a multiplier, and this document now matches them.

---

## 4. Pluggable Face Recognition Abstraction (`IFaceProvider`)

To ensure flexibility, the face recognition subsystem uses a strategy pattern. Core NestJS services interact strictly with an abstract interface.

```typescript
export interface FaceDetectionResult {
  boundingBox: [number, number, number, number];
  confidence: number;
  embedding: number[]; // 512-dimensional vector
  qualityScore: number; // gates whether this result is usable for matching/enrollment
}

export interface IFaceProvider {
  name: string;
  isAvailable(): Promise<boolean>;
  extractEmbeddings(imageBuffer: Buffer): Promise<FaceDetectionResult[]>;
  compareEmbeddings(embedding1: number[], embedding2: number[]): Promise<number>;
}
```

### Supported Provider Drivers

1. **Frigate Native Driver**:
   - Uses face detection snapshots emitted directly by Frigate NVR when configured with face plugins.
   - Low overhead, zero extra GPU usage.
2. **InsightFace Driver (Python Service)**:
   - Uses `buffalo_l` / ArcFace model.
   - Generates 512-d embeddings with state-of-the-art accuracy under diverse lighting and camera angles.
3. **Mock Provider (Development tier only)**:
   - Returns random or deterministic stub embeddings for offline testing without ML dependencies.
   - Not used on Budget tier — Budget runs real detection with reduced AI capabilities (basic standing detection, no face recognition), per the hardware profile definitions in `blueprint.md`.

### 4.1 Provider Selection by Hardware Profile

| Hardware Profile | Default Face Provider | Notes |
| :--- | :--- | :--- |
| Development | Mock Provider | No ML dependencies required; enables full-stack testing on any machine. |
| Budget | *Disabled* | Reduced AI capabilities; face recognition is not active on this tier. |
| Recommended | Frigate Native | Low overhead, matches "Basic Face Recognition" tier feature. |
| Performance | InsightFace (ArcFace) | GPU/TPU available; matches "High-Accuracy Face Recognition" tier feature. |

Provider selection is driven by the Hardware Profile Detection component (`03-architecture.md` §2.9) and can be overridden via configuration, consistent with the platform's Configuration First principle.

---

## 5. AI Evaluation Criteria

Per the testing strategy in `blueprint.md` / `09-testing.md`, each model/heuristic in this pipeline must be benchmarked, not just implemented:

- **Loitering & standing detection**: measured against a labeled clip set for precision/recall and false positive rate per hardware tier (detection thresholds may need per-tier tuning as frame rate/resolution drop).
- **Repeated crossing detection**: false positive rate under normal foot traffic (e.g. mail delivery, pets) vs. true positive rate on labeled suspicious-activity clips.
- **Face recognition**: accuracy benchmarked separately per provider (Frigate Native, InsightFace) and across varying lighting conditions, distances, and angles, since accuracy is expected to differ meaningfully between tiers.
- **Threat scoring**: no ground-truth "correct" score exists, so this is validated indirectly — via user-facing acceptance (does a high score correlate with events users actually consider concerning) rather than a precision/recall metric.

Benchmark results should be re-run whenever a provider, model version, or scoring weight changes, and tracked over time to catch regressions.
