# ADR-003: Face Recognition Provider Abstraction Strategy

- **Status**: Accepted
- **Date**: 2026-08-02
- **Deciders**: Solo Developer / Project Maintainer (per `00-project-charter.md` §10)

---

## 1. Context and Problem Statement

Facial recognition technologies vary significantly in hardware footprint, accuracy, and deployment dependencies. A low-tier single-board computer (Raspberry Pi 5) cannot run heavy PyTorch ArcFace models without causing CPU starvation, while a GPU server can easily process high-resolution embeddings. We need a facial recognition architecture that remains completely decoupled from core NestJS business logic — and this decision is also a direct hedge against a risk accepted in ADR-001: Frigate's native face plugin is optional and not guaranteed accurate enough on its own.

---

## 2. Considered Options

1. **Option A**: Hardcode a single provider (e.g. always InsightFace) across all deployments.
2. **Option B**: One independent microservice per provider, each with its own bespoke API, selected at deployment time via infrastructure config rather than an in-code interface.
3. **Option C**: A shared `IFaceProvider` strategy interface, with provider implementations swapped via dependency injection at runtime.

### Why Options A and B Were Rejected
- **Option A (hardcode InsightFace)** was rejected because it would make face recognition simply unavailable — not degraded, unavailable — on Budget-tier hardware (Raspberry Pi 5) that cannot run ArcFace models, directly violating the Graceful Degradation principle. Hardcoding Frigate-native instead would solve the low-end case but sacrifice the accuracy the Performance tier is capable of.
- **Option B (per-provider microservices, no shared interface)** was rejected because it would push the burden of understanding each provider's API shape onto the Rule Engine and core business logic, violating FR-FRS-01's requirement that provider swaps require zero changes to core NestJS logic. It also makes benchmarking providers against each other (`04-ai-design.md` §5) harder, since there's no common contract to test against.

---

## 3. Decision Outcome

**Chosen Strategy**: Implement an abstract TypeScript interface (`IFaceProvider`) supporting runtime provider selection via dependency injection, with the active driver determined by the detected hardware profile (FR-HOS-03) unless explicitly overridden by configuration.

### Supported Providers and Hardware Profile Mapping
Per `04-ai-design.md` §4.1 — this ADR and that document must stay in sync, since drift here would mean the design doc and the decision record disagree on what actually ships:

| Provider | Hardware Profile | Notes |
| :--- | :--- | :--- |
| **Mock Driver** | Development **only** | Deterministic stub embeddings; no ML dependencies. Not used on Budget — see below. |
| *(disabled)* | Budget | Face recognition is off on this tier; it is not mocked and not degraded-but-present. Reduced AI capabilities per the blueprint's hardware profiles mean this feature simply isn't active. |
| **Frigate Native Driver** | Recommended | Delegates detection and matching to Frigate when present; low overhead, zero extra GPU usage. |
| **InsightFace Python Service Driver** | Performance | High-accuracy ArcFace 512-d vector generation running in a separate container, using GPU/TPU acceleration when available. |

```typescript
export interface FaceDetectionResult {
  boundingBox: [number, number, number, number];
  confidence: number;
  embedding: number[]; // 512-dimensional vector — see "Fixed Embedding Dimensionality" risk below
  qualityScore: number; // gates whether a result is usable for matching/enrollment
}

export interface IFaceProvider {
  name: string;
  isAvailable(): Promise<boolean>;
  extractEmbeddings(imageBuffer: Buffer): Promise<FaceDetectionResult[]>;
  // Returns a cosine similarity score in [0, 1] — all providers must produce
  // scores comparable on this scale, since matching is ultimately done via a
  // single pgvector cosine-distance HNSW index (05-data-model.md §3.4), not
  // per-provider comparison logic.
  compareEmbeddings(emb1: number[], emb2: number[]): Promise<number>;
}
```

### Benefits
- Core application code never references specific ML frameworks.
- Alternative providers (e.g. DeepFace, CompreFace) can be added as additional plugin drivers in the future — not yet scheduled; only Frigate Native and InsightFace are MVP drivers per `10-roadmap.md` Milestone 3.

---

## 4. Negatives / Accepted Risks

- **Fixed embedding dimensionality is a real coupling, not eliminated by the interface**: `face_embeddings.embedding` and `face_recognitions.embedding` are both `vector(512)` columns with a cosine-distance HNSW index. Any future provider that produces a different dimensionality or a non-cosine-comparable embedding space would require a database migration (and likely re-enrollment of all existing profiles) — the abstraction makes *code* swappable, not the underlying vector schema. This is an accepted, bounded risk: 512-d ArcFace-family output is the de facto standard for the providers actually planned.
- **Quality/confidence semantics may not be perfectly comparable across providers**: `qualityScore` and `confidence` are defined generically enough that Frigate-native and InsightFace may compute them differently under the hood. Benchmarking (`04-ai-design.md` §5) is required per-provider specifically because "same interface" does not guarantee "same accuracy behavior."
- **Provider switching mid-deployment requires re-evaluation, not just a config change**: swapping a camera from Recommended-tier (Frigate Native) to a rebuilt Performance-tier host (InsightFace) means existing enrolled embeddings should ideally be re-generated from source photos rather than assumed interchangeable, even though both are nominally 512-d vectors.

---

## 5. Consequences

- Face provider selection is driven by the Hardware Profile Detection component (`03-architecture.md` §2.9) by default, with configuration override available per the platform's Configuration First principle.
- Because Mock is Development-only (not a general low-power fallback), Budget-tier deployments must clearly communicate to users that face recognition is unavailable on that tier — this is a product/UX consequence of the decision, not just a technical one.
- `FaceDetectionResult` and `IFaceProvider` are shared verbatim between this ADR and `04-ai-design.md` §4; any change to the interface must update both documents together.

---

## 6. Traceability

This decision implements `02-srs.md` FR-FRS-01..06, is detailed further in `04-ai-design.md` §4, relies on the schema in `05-data-model.md` §3.4–3.5, and is exposed via `06-api-spec.md` §1.6. It is a direct downstream consequence of the face-recognition risk accepted in ADR-001.
