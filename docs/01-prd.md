# 01 - Product Requirements Document (PRD)

## 1. Product Summary & User Personas

Sentinel AI addresses the security and privacy needs of home automation enthusiasts, privacy-conscious homeowners, and solo developers seeking advanced video analytics without recurring SaaS subscriptions or cloud privacy risks. It extends Frigate rather than replacing it, focusing product effort on event interpretation, behavior analysis, identity, and user experience.

### Target Personas
- **The Self-Hoster / Privacy Enthusiast**: Runs Home Assistant, values 100% local control, refuses cloud security cameras.
- **The Budget Security Techie**: Recycles old laptops, Android phones, or Raspberry Pis for home security monitoring.
- **The Power User**: Deploys multi-camera N100 / GPU nodes with custom zones, facial recognition, and complex automation rules.

---

## 2. Non-Functional Requirements

These apply across all features and personas, and are treated as first-class requirements rather than implementation detail:

- **NFR-01 — Local-First Operation**: Recording, detection, behavior analysis, rule evaluation, and the dashboard must all continue functioning with no internet connection. Only notifications and remote access may depend on outbound connectivity.
- **NFR-02 — Privacy by Default**: Video, snapshots, and face embeddings never leave the local network unless the user explicitly opts into a cloud integration.
- **NFR-03 — Graceful Hardware Degradation**: The active feature set is determined automatically by the detected hardware profile (Development/Budget/Recommended/Performance); no manual tuning should be required to get a working, appropriately-scoped deployment.
- **NFR-04 — Extend, Don't Duplicate**: Ingestion, recording, motion/object detection, tracking, and streaming are always sourced from Frigate/go2rtc; Sentinel AI never re-implements them.
- **NFR-05 — Resilience**: The system must recover cleanly from camera disconnects, MQTT restarts, database restarts, disk-full conditions, and power loss without data corruption or requiring manual intervention.
- **NFR-06 — Streaming Latency**: Live view latency should be under 500ms via WebRTC, with automatic fallback to MJPEG when WebRTC is unavailable.
- **NFR-07 — UI Language Support (proposed, see ADR-011)**: The dashboard UI must render in the active locale from the EN (default) + ES + DE set, covering UI surfaces only per `12-localization.md`.

---

## 3. Hardware Profiles & Feature Tiers

Sentinel AI dynamically evaluates host capabilities to enable or disable computationally intensive pipelines.

| Hardware Tier | Target Hardware | Camera Count | Active Features |
| :--- | :--- | :--- | :--- |
| **Development** | Laptop / Desktop / USB Webcam | 1 Camera | Core Ingest, Live View, Basic Rules, Mock AI |
| **Budget** | Raspberry Pi 5 (4GB/8GB) | 1–2 Cameras | Frigate Ingest, Live Player, Simple Rule Alerts, Storage Estimation, Basic Standing Detection |
| **Recommended** | Intel N100 Mini PC (16GB) | 4–8 Cameras | Full Rule Engine, Loitering/Standing Analytics, Notifications, Threat Scoring, Basic Face Recognition |
| **Performance** | Intel i5/i7 + Coral TPU / NVIDIA GPU | 8+ Cameras | Full Behavioral Analytics, High-Accuracy Face Recognition (InsightFace), Multi-zone tracking, AI Evaluation |

---

## 4. Supported Camera Ingestion

Sentinel AI processes camera feeds ingested via Frigate. Internally every source is treated as a generic Video Source:
- **PoE RTSP Cameras**: Primary recommended target (Dahua, Hikvision, Reolink, Axis).
- **ONVIF / WiFi RTSP Cameras**: Standard consumer RTSP endpoints.
- **USB Webcams**: Connected directly to the host node.
- **Repurposed Mobile Devices**: Android/iOS devices running RTSP server applications (e.g. IP Webcam).
- *Future*: Doorbells, PTZ cameras, thermal cameras (not in current scope — tracked for post-Milestone 4).

---

## 5. User Stories & Functional Capabilities

Each story is tagged with the roadmap milestone (see `10-roadmap.md` / charter §7) it belongs to, for traceability.

### 5.1 Onboarding & Operations *(Milestone 0)*
- **US-00a**: As a user, I want to add a camera by providing its RTSP/ONVIF connection details so that Sentinel AI and Frigate begin ingesting it without manual config-file editing.
- **US-00b**: As a user, I want to see each camera's recording and storage status on a health dashboard (camera online/offline, CPU, memory, AI service status) so I can trust the system is actually protecting my home.
- **US-00c**: As a user, I want to play back past recordings by camera and time range so I can review footage after an event.
- **US-00d**: As a user, I want a storage estimation tool based on my cameras' resolution/bitrate and retention settings so I can size my disk before I run out of space.

### 5.2 Event Interpretation & Behavior *(Milestone 1–2)*
- **US-01**: As a user, I want to define polygonal zones (e.g. "Front Porch", "Driveway") so that events are evaluated in geographic context. *(M1)*
- **US-02**: As a user, I want the system to detect loitering (a person remaining in a zone beyond a configured duration threshold). *(M2)*
- **US-03**: As a user, I want the system to detect repeated zone boundary crossings within a short time window to identify suspicious activity. *(M2)*
- **US-03a**: As a user, I want to build custom rules (zone + object type + time window + conditions) without writing code, so I can tailor alerts to my property. *(M1)*

### 5.3 Face Recognition & Identity *(Milestone 3)*
- **US-04**: As a user, I want to enroll face profile photos for family members and recognized visitors.
- **US-05**: As a user, I want unassigned face snapshots attached to person events so I can quickly assign or reject face profiles.
- **US-05a**: As a user, I want to see a visitor history per recognized identity (first seen, last seen, visit frequency) so I can spot unusual patterns.
- **US-05b**: As an operator, I want face recognition to run through a swappable provider (Frigate-native by default, InsightFace/ArcFace as alternatives) so accuracy can improve on better hardware without changing how the rest of the system works.

### 5.4 Threat Scoring & Notifications *(Milestone 1–2)*
- **US-06**: As a user, I want each event assigned a calculated threat score (0–100) based on time of day, zone risk, identity match, and behavior. *(M2)*
- **US-07**: As a user, I want real-time notification alerts (Telegram, Email, Push) triggered when threat scores exceed defined thresholds, so I'm informed without needing to watch the dashboard. *(M1)*
- **US-07a**: As a user, I want notifications to be entirely optional add-ons that never affect recording or detection, so a failed notification channel can't compromise my security coverage. *(M1)*

### 5.5 Dashboard & Streaming *(Milestone 0–1)*
- **US-08**: As a user, I want low-latency live streams (< 500ms latency) using WebRTC via go2rtc embedded in the frontend dashboard, with automatic MJPEG fallback. *(M0)*
- **US-09**: As a user, I want an event timeline dashboard filtered by date, camera, threat score, face identity, and zone. *(M1, face identity filter depends on M3)*
- **US-10**: As a Spanish/German-speaking user, I want the dashboard UI in my language so I can operate Sentinel AI without English. *(M1, proposed, see ADR-011)*

### 5.6 Multi-user & multitenant (Milestone 4)

Proposed, not yet enforced (see ADR-009; RBAC roles per `07-security.md` §2.4).
- **US-MT-01**: As a site owner, I want to invite a site-admin for my site so they can manage its cameras, zones, rules, and channels without touching other sites. *(M4)*
- **US-MT-02**: As an operator, I want to view and acknowledge only my assigned site/cameras so I am never exposed to locations outside my remit. *(M4)*
- **US-MT-03**: As a viewer, I want read-only access to my assigned cameras with no snapshot export so I can check in without risk of data exfiltration. *(M4)*
- **US-MT-04**: As a site-admin, I want a per-site audit trail so accountability stays scoped to my site. *(M4)*

---

## 6. Out of Scope for Current Roadmap (Milestone 4+)

The following are acknowledged product needs but are explicitly deferred to Milestone 4 ("Platform") and should not be assumed available in earlier releases:
- Multi-site management (monitoring more than one physical location from one instance) — M4 scope: see §5.6 + ADR-009 (deferred until Milestone 4).
- Role-based access control (RBAC) and multi-user permissions — M4 scope: see §5.6 + ADR-009 (deferred until Milestone 4).
- Multi-factor authentication (MFA).
- Plugin system and public API for third-party integrations.
- Additional notification channels beyond Telegram/Email/Push (SMS, Discord, Slack, MQTT, Home Assistant, generic Webhooks).
- Doorbell, PTZ, and thermal camera support.

---

## 7. Future Notification Channels

Current (in scope, US-07): Telegram, Email, Push notifications.

Future (out of scope until Milestone 4+): SMS, Discord, Slack, MQTT, Home Assistant, generic Webhooks.
