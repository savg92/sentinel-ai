# ADR-005: Hardware Profiles and Graceful Feature Degradation

- **Status**: Accepted
- **Date**: 2026-08-02
- **Deciders**: Solo Developer / Project Maintainer (per `00-project-charter.md` §10)

---

## 1. Context and Problem Statement

Users will deploy Sentinel AI across vastly different hardware setups — ranging from low-end Raspberry Pi 5 boards to high-end Intel i7/NVIDIA workstations. Hardcoding heavy AI features will cause crashes, thermal throttling, or simply unusable latency on SBCs. We need a way to automatically adapt the active feature set to whatever hardware the system finds itself running on, without requiring the user to manually understand what their hardware can and can't support.

---

## 2. Considered Options

1. **Option A**: Target a single fixed hardware baseline (e.g. require an N100-class machine) and document lower-end setups as unsupported.
2. **Option B**: Fully manual, user-configured feature toggles — no automatic detection at all.
3. **Option C**: Cloud-based dynamic scaling (offload heavy inference to a cloud GPU when local hardware is insufficient).
4. **Option D**: Runtime hardware inspection with automatic, configuration-driven feature flags, with manual override available.

### Why Options A–C Were Rejected
- **Option A (single fixed baseline)** was rejected because it excludes the Budget Security Techie persona (`01-prd.md` §1) entirely and contradicts the Hardware Agnostic goal stated in the charter — a Raspberry Pi 5 owner should get a working, if reduced, deployment rather than an unsupported one.
- **Option B (fully manual toggles)** was rejected because it pushes a hardware-capability decision onto users who may not know whether their machine has usable GPU acceleration, violating the Configuration First principle's intent of sensible defaults — configuration should override automatic behavior, not replace it entirely.
- **Option C (cloud-based scaling)** was rejected outright as a direct violation of the Local-First and Privacy-First principles: offloading inference to the cloud means video or embedding data leaving the local network, which is exactly what the platform exists to avoid.

---

## 3. Decision Outcome

**Chosen Strategy**: Implement runtime hardware inspection at startup and configuration-driven feature flags (`HardwareProfiles`), owned by the Health & Observability service (`03-architecture.md` §2.9, FR-HOS-03), with a manual override available for cases where auto-detection gets it wrong.

### Detection Signals
Profile assignment is based on a small set of concrete, checkable signals rather than a subjective "guess":
- Presence of a Coral TPU device (`/dev/bus/usb` passthrough) or an NVIDIA runtime (`nvidia-smi` / `runtime: nvidia` availability).
- CPU core count and architecture (e.g. ARM SBC vs. x86 mini-PC vs. desktop-class).
- Available system RAM.
- Explicit `HARDWARE_PROFILE` environment variable override (`auto | development | budget | recommended | performance`), per `08-deployment.md` §5 — since heuristic detection can misfire (e.g. a VM with incomplete TPU passthrough), operators can pin a profile directly rather than being stuck with a misdetection.

### Hardware Profiles Matrix
This matrix must stay in sync with `04-ai-design.md` §4.1 (face provider mapping), `08-deployment.md` §5 (compose overrides), and `09-testing.md` §2.8 (hardware validation scope):

| Profile | Target Hardware | Cameras | Face Recognition | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Development** | Laptop / Desktop | 1 | Mock Driver (ADR-003) | No TPU device mount; `docker-compose.dev.yml` |
| **Budget** | Raspberry Pi 5 | 1–2 | **Disabled** — not mocked, not degraded-but-present; simply off on this tier | Simple rule engine only; `docker-compose.yml` base with no TPU mount |
| **Recommended** | Intel N100 Mini PC | 4–8 | Frigate Native Driver (ADR-003) | Behavior analytics, notification engine; `docker-compose.yml` base |
| **Performance** | Intel i5/i7 + Coral TPU / NVIDIA GPU | 8+ | InsightFace Driver (ADR-003) | Multi-zone spatial analytics; `docker-compose.performance.yml` adds TPU/GPU device access |

---

## 4. Negatives / Accepted Risks

- **Detection can misfire**: a virtualized environment with incomplete device passthrough, or unusual hardware combinations, could be misclassified. The manual `HARDWARE_PROFILE` override exists specifically to mitigate this, but it means the "fully automatic" experience isn't guaranteed in every environment.
- **Four profiles multiply the testing surface**: every feature that varies by profile needs validation on all four tiers (`09-testing.md` §2.8), which is a real ongoing maintenance cost for a solo developer, not a one-time design cost.
- **Profile boundaries are somewhat arbitrary**: real-world hardware exists on a continuum (e.g. an N100 with 8GB vs 16GB RAM), and the four discrete tiers are an approximation. Edge-case hardware may run better or worse than its assigned profile predicts.

---

## 5. Consequences

- Every AI-adjacent subsystem (face recognition, behavior analytics load, camera count limits) must consult the active hardware profile rather than assuming a fixed capability set — this is why `IFaceProvider` selection (ADR-003) is profile-driven rather than hardcoded.
- Deployment requires profile-specific Docker Compose overrides (`08-deployment.md` §5) rather than a single one-size-fits-all compose file, adding a small amount of deployment complexity in exchange for correctness on constrained hardware.
- Hardware validation is a mandatory, named category in the testing strategy (`09-testing.md` §2.8) precisely because this ADR makes hardware-dependent behavior a first-class, testable concern rather than an incidental one.

---

## 6. Traceability

This decision implements `02-srs.md` FR-HOS-03 and NFR-HW-01/02, is detailed further in `03-architecture.md` §1.3 and §2.9, drives the provider selection in ADR-003, and is validated per `09-testing.md` §2.8. Deployment mechanics live in `08-deployment.md` §5.
