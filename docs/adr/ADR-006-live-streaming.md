# ADR-006: Selection of go2rtc and WebRTC for Live Video Streaming

- **Status**: Accepted
- **Date**: 2026-08-02
- **Deciders**: Solo Developer / Project Maintainer (per `00-project-charter.md` §10)

---

## 1. Context and Problem Statement

Home surveillance dashboards require low-latency live camera view streams (`< 500ms`, per `02-srs.md` NFR-PERF-02). Traditional HLS/DASH protocols incur 5–10 second latencies, which are inadequate for real-time security response — a 5-second-old "live" view during an active event is close to useless for the platform's core purpose.

---

## 2. Considered Options

1. **Option A**: HLS/DASH adaptive streaming (widely compatible, but 5–10s latency).
2. **Option B**: Raw RTSP relayed directly to the browser (requires a browser plugin or non-native player; not viable for a modern web dashboard without extra client software).
3. **Option C**: A custom WebRTC signaling/media server built in-house.
4. **Option D**: `go2rtc` (bundled with Frigate) as the WebRTC/streaming layer, with MJPEG as the fallback when WebRTC negotiation fails.

### Why Options A–C Were Rejected
- **Option A (HLS/DASH)** was rejected on latency alone — it cannot meet the `< 500ms` requirement under any reasonable configuration; segment-based protocols have a latency floor that WebRTC doesn't share.
- **Option B (raw RTSP to browser)** was rejected because it isn't natively playable in a standard browser without a plugin or transcoding layer, which would effectively require building most of what `go2rtc` already provides.
- **Option C (custom WebRTC server)** was rejected as unnecessary effort duplication: `go2rtc` is already bundled with and tightly integrated into Frigate (ADR-001), so building a parallel signaling/media server would both violate the Extend Instead of Replace principle and add a component to maintain solo that already exists, tested, inside the dependency this platform already runs.

---

## 3. Decision Outcome

**Chosen Strategy**: **`go2rtc` with WebRTC as the primary stream transport, falling back to MJPEG when WebRTC negotiation fails.** This is a two-tier model, consistent across `01-prd.md` NFR-06, `02-srs.md` NFR-PERF-02, `03-architecture.md`, and `06-api-spec.md` §1.2 — no intermediate MSE tier is introduced, to keep the fallback behavior identical everywhere it's described and tested.

### Key Rationale
- `go2rtc` is built directly into Frigate NVR containers — no separate service to deploy or version-match (ADR-001).
- WebRTC provides sub-500ms video latency natively in modern browsers, satisfying NFR-PERF-02 directly.
- MJPEG fallback activates automatically when WebRTC network negotiation (STUN/ICE) fails on constrained or unusual local network setups — higher latency, but universally supported by any browser with no negotiation required, guaranteeing a live view always exists even in the worst case.

---

## 4. Negatives / Accepted Risks

- **STUN/ICE negotiation can fail on some local networks** (e.g. unusual Docker bridge/NAT configurations, some VPN setups), triggering the MJPEG fallback and its higher latency. This is accepted as a graceful degradation rather than a failure, but it does mean "sub-500ms" isn't a universal guarantee across every possible network topology.
- **This decision is the direct cause of a security/architecture trade-off made in `08-deployment.md` §4**: go2rtc's stream ports (8554 RTSP, 8555 WebRTC) are exposed directly on the LAN, bypassing the Traefik reverse proxy, because relaying WebRTC/RTSP through an HTTP proxy would reintroduce the latency this ADR exists to avoid. That means these two ports sit outside the TLS-terminated, auth-fronted boundary that protects the rest of the API — acceptable under the Local-First, Opt-In Egress model (`07-security.md` §1) since they're never forwarded to the WAN, but it is a direct consequence of choosing WebRTC/go2rtc that should be traceable back to this decision, not discovered independently in the deployment doc.
- **Coupling to go2rtc's release cadence**: since go2rtc ships inside the Frigate container (ADR-001), a breaking change in go2rtc's WebRTC implementation is only fixable by waiting on or coordinating with a Frigate image update — Sentinel AI has no independent update path for this component.

---

## 5. Consequences

- `GET /cameras/:id/stream` (`06-api-spec.md` §1.2) returns go2rtc's WebRTC SDP configuration directly; the frontend's live player component must implement the WebRTC-to-MJPEG fallback logic itself, since the backend doesn't (and can't, ahead of time) know whether a given client's negotiation will succeed.
- Stream ports are LAN-exposed outside the reverse proxy, as detailed in §4 above — this is a standing exception to "everything goes through Traefik" that any future security review should treat as intentional, not an oversight.
- No independent go2rtc upgrade path exists; go2rtc version is pinned to whatever ships in the chosen Frigate image tag (`08-deployment.md` §2).

---

## 6. Traceability

This decision implements `02-srs.md` NFR-PERF-02 and `01-prd.md` NFR-06, is exposed via `06-api-spec.md` §1.2, and directly produced the port-exposure trade-off documented in `08-deployment.md` §4. It depends on ADR-001's selection of Frigate, since go2rtc ships as part of that dependency rather than as an independent choice.
