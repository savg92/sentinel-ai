# ADR-006: Selection of go2rtc and WebRTC for Live Video Streaming

- **Status**: Accepted (amended 2026-10-17 — see §7)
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

---

## 7. Amendment (2026-10-17): implemented as snapshot-proxied MJPEG

The two-tier WebRTC→MJPEG model above did not survive contact with the real fleet. What ships today, and why:

**go2rtc/WebRTC was dropped as the live-view path.** Three findings, each verified live against constrained sources (IP Webcam on Android):
1. Port 8555 is WebRTC-only and its endpoint resets on connection; the embedded go2rtc ships **zero configured streams**.
2. Every restream (WebRTC *or* go2rtc MJPEG) pulls a **second source connection per viewer**. IP Webcam and comparable apps cap concurrent consumers and silently starve the duplicate with EOF/zero frames — verified directly.
3. Frigate 0.18 exposes no camera-level MJPEG endpoint (`/api/:cam/live`, `/mjpeg`, `/mjpeg/old` all 404); `latest.jpg` is the only frame source.

So live view is **Frigate `latest.jpg` snapshots proxied by the backend and re-emitted as MJPEG multipart** (`GET /cameras/:id/mjpeg`, view-token authenticated). This preserves the original §5 benefit that matters most: the browser needs neither camera/broker credentials nor Docker hostnames, and every registered camera is watchable with zero per-camera extra config.

**Latency (NFR-PERF-02 is about the user-visible path).** Measured rather than assumed: Frigate refreshed `latest.jpg` faster than the backend polled, so the delay was ours. Three fixes, all verified:
- camera/site authorization resolved **once** per stream instead of two DB queries per frame;
- poll interval 500ms → **150ms**;
- unchanged frames suppressed rather than relayed (lower bandwidth, same latency);
- cameras run `detect.fps: 10` so snapshots are fresher — 5 cameras at 10.1fps with 0 skipped, Frigate CPU ~82% of 8 cores.

Delivered rate through the public endpoint went **1.75 → 6.4 fps**; the residual floor is camera-side encode + LAN transit.

**What this amendment does not change:** §4's port-exposure trade-off still stands for operators who publish 8554/8555, and go2rtc remains bundled (ADR-001) — it is simply not in the live-view path anymore. Should a future source tolerate extra connections, WebRTC can be reintroduced as an *additional* tier behind a per-camera capability check rather than a default, since the failure mode it fixes (poll jitter) is now small.

## 8. Amendment (2026-11-01): audio, playback, and client-side capture

MJPEG carries pictures only, and the dashboard still needs the rest of an operator's toolkit. Each addition stays deliberately optional so a constrained camera or a missing recording never degrades live view:

- **Audio** — `GET /cameras/:id/audio` spawns one ffmpeg pull of the camera source and relays MP3, only after the operator presses Sound. Constrained phones cap concurrent consumers, so silence is the correct default; a camera without an audio track answers 503 and the UI says so.
- **Playback** — Frigate owns recordings. Provisioning writes `record.enabled: true` with `record.continuous.days` set to the camera's `retention_days` (Frigate 0.12+ leaves recording off otherwise, so the `record` input role alone produced no footage). `GET /cameras/:id/vod/*` proxies nginx-vod HLS and rewrites every playlist URI to a token-carrying backend URL (hls.js for Chrome/Firefox, native HLS for Safari); `GET /cameras/:id/clip` streams Frigate's on-demand MP4 export for evidence. Sentinel never copies or re-encodes footage.
- **Live record** — the browser captures the on-screen MJPEG frames via canvas + `MediaRecorder` (plus relayed audio when Sound is on). No server transcode, no extra camera connection; capture rate is bounded by the MJPEG delivery rate (currently ~6–8 fps).
- **Zoom** — digital zoom/pan in the player works on any camera (1×–8×). ONVIF `zoomIn`/`zoomOut` are offered additionally when the camera exposes optical zoom.
