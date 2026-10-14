# 09 - Testing Strategy & Quality Assurance

## 1. Testing Pyramid

Sentinel AI adheres to a strict testing pyramid to ensure software stability, AI reliability, security posture, and performance scalability across different hardware tiers.

```mermaid
flowchart TB
    SEC["Security Testing"] --> HW["Hardware Validation"]
    HW --> PERF["Performance Testing"]
    PERF --> AI["AI Evaluation & Precision Tests"]
    AI --> E2E["End-to-End (E2E) Workflow Tests"]
    E2E --> INT["Integration Tests (Postgres, MQTT, Redis, Notifications)"]
    INT --> UNIT["Unit Tests (Rules, Math, Utils, Auth)"]
```

Read bottom-up: unit tests are the largest, fastest, most numerous layer; each layer above it runs less frequently and covers broader, slower-to-verify concerns.

---

## 2. Test Execution Details

### 2.1 Unit Testing
- **Scope**: Rule Engine logic, threat scoring calculation ($S_{\text{threat}}$ per `04-ai-design.md` §3), configuration parsers, Argon2id password hashing utilities, JWT signing/verification helpers, retention/partitioning date-math utilities, TanStack Query hooks (query clients, mutation behavior, query key factories), and `api-client.ts` typed response handling.
- **Frontend query testing**: Each `lib/queries/` hook is validated with mock `apiJson` responses to ensure query keys, enabled conditions, stale time, and mutation invalidation patterns work correctly.
- **Frameworks**: Jest / Vitest (TypeScript), pytest (Python).
- **Coverage Target**: $> 85\%$ line coverage on core business logic.

### 2.2 Integration Testing
- **Scope**: Frigate MQTT payload parser, PostgreSQL `pgvector` CRUD operations (including HNSW index queries), BullMQ job queue consumption, NestJS API endpoint validation across all groups in `06-api-spec.md` (cameras, zones, rules, events, faces, notifications, audit log), notification channel delivery (Telegram/email/push, mocked at the transport boundary), WebSocket event emission (`event:new`, `threat:alert`, `face:recognition`, `notification:sent`, `health:update`).
- **Environment**: Containerized PostgreSQL + Redis + MQTT broker spinning up via Testcontainers.

### 2.3 End-to-End (E2E) Testing
- **Scope**: Complete user journeys: camera onboarding, viewing low-latency streams, defining zones and rules, rule execution triggering a threat score and notification, receiving threat alerts, enrolling and reviewing (assign/reject) faces, recording playback for a given time range, storage estimation display.
- **Framework**: HTTP journey suites against the booted app (`backend/src/app-matrix.spec.ts`: global 401/403/`site_forbidden` matrix; `app-journey.spec.ts`: degraded-mode user journey with validation, NoSite reads, and fail-closed tenancy), plus a headless-Chromium browser pass (`frontend/e2e/browser-pass.mjs`, `bun run test:e2e`) driving the real dashboard: UI login, nav, all Tier 3 pages with live data, audit-chain verify button, channel JSON guard, and ES locale switch. Run it with `E2E_BASE`/`E2E_USER`/`E2E_PASS`/`E2E_SITE` against a stack built with matching `NEXT_PUBLIC_*` build args; requires `CORS_ORIGINS` to include the test origin.
- **Note**: journey suites boot with `SKIP_DB`/`SKIP_REDIS`/`SKIP_MQTT` and generated RSA keys, so they run anywhere without containers; positive membership flows run against the live stack instead.
- **Note**: E2E runs use the Mock face provider (`04-ai-design.md` §4, Development-tier only) so the suite can execute without ML dependencies or GPU access in CI.
- **Locale matrix (see ADR-011)**: each dashboard flow runs once per EN/ES/DE locale, asserting no missing-key fallback leakage and no layout breakage. Automated catalog gates (`frontend/src/lib/locales/locales.spec.ts`: full ES/DE key coverage, no blank strings, interpolation-placeholder parity with EN) run in CI; native-speaker review is recommended before release but is not a ship blocker.

### 2.4 AI Evaluation & Benchmarking
- **Precision / Recall Metrics**:
  - Loitering detection: false positive rate $< 5\%$, false negative rate $< 10\%$, against labeled clips.
  - Standing detection: false positive rate $< 5\%$ against labeled clips distinguishing standing from transient motion.
  - Repeated crossing detection: false positive rate under normal foot traffic (deliveries, pets) $< 10\%$.
  - Face recognition precision (under variable lighting, angle, and distance): $> 95\%$ accuracy, benchmarked separately per provider (Frigate Native vs. InsightFace) per `04-ai-design.md` §5, since accuracy is expected to differ by tier.
- **Benchmark Suite**: Set of 50 synthetic test video clips evaluated against expected threat scores and recognized face profiles; re-run whenever a provider, model version, or scoring weight changes (regression tracking).
- **Threat scoring validation**: since no ground-truth "correct" score exists, this is validated via a labeled panel of "would a user consider this concerning" judgments rather than precision/recall, per `04-ai-design.md` §5.

### 2.5 Performance Testing
Validates the latency and throughput budgets defined in `02-srs.md` §4.1:

| Scenario | Target | Requirement |
| :--- | :--- | :--- |
| 1 camera (Budget) | Event latency $< 200\text{ ms}$ | NFR-PERF-01 |
| 2 cameras (Budget) | No dropped durable events | NFR-PERF-04 |
| 4 cameras (Recommended) | Event latency $< 200\text{ ms}$, stream latency $< 500\text{ ms}$ | NFR-PERF-01, NFR-PERF-02 |
| 8 cameras (Recommended/Performance) | No dropped durable events, stable CPU/RAM under sustained load | NFR-PERF-04 |
| 10,000 enrolled faces | Vector similarity query $< 50\text{ ms}$ | NFR-PERF-03 |

Also measured: container cold-start time per hardware profile, and dashboard time-to-interactive on Budget-tier hardware.

### 2.6 Reliability Testing
- **Fault Recovery Verification**:
  - Internet disconnect during active detection and recording (verifies Local-First operation continues per NFR-REL-01).
  - Camera disconnect and reconnect mid-stream.
  - MQTT broker restart (`kill -9 sentinel_mosquitto`) — verifies Event Ingest's exponential backoff reconnection (FR-EIS-04) and no durable event loss.
  - Abrupt container termination (`kill -9 sentinel_postgres`) and recovery validation against the startup sequence in `08-deployment.md` §2 (Postgres → Redis → MQTT → NestJS → Frontend).
  - Disk space saturation simulation ($> 90\%$ full) — verifies Storage & Retention Service pruning behavior (FR-STORE-03).
  - Full host reboot and power-loss simulation, verifying clean auto-healing per NFR-REL-02.

### 2.7 Security Testing
Directly validates `07-security.md`:
- **Authentication**: JWT RS256 signing/verification, 15-minute access token expiry, refresh token rotation and revocation via `/auth/logout`.
- **Authorization**: single-admin model enforcement (pre–Milestone 4); confirms no endpoint silently grants elevated access.
- **Session handling**: `HttpOnly`/`SameSite=Strict` refresh cookie behavior; WebSocket handshake rejects connections without a valid access token.
- **Rate limiting**: general API throttling (100 req/min/IP) and the stricter `/auth/login` limit (5 attempts/min/IP with backoff), including verification that failed attempts are written to the audit log.
- **Password hashing verification**: Argon2id parameters (memory/time/parallelism cost) match the spec; verifies hashes are never logged or returned in API responses.
- **Secret redaction**: camera RTSP credentials never appear in plaintext in API responses or logs (`07-security.md` §3).
- **Backup integrity**: verifies that a restored backup produces a working system with no silent data loss. *This test category depends on a backup/restore procedure that is not yet defined in `08-deployment.md` — adding one is a prerequisite for this test to be implementable, and is flagged here as an open dependency rather than assumed.*

### 2.8 Hardware Validation
Validates functionality (not just performance) across all four defined hardware profiles:
- **Development**: old desktop/laptop with USB webcam, Mock face provider.
- **Budget**: Raspberry Pi 5, no Coral TPU, reduced AI capabilities.
- **Recommended**: Intel N100 Mini PC.
- **Performance**: Intel i5/i7 with Coral TPU and/or NVIDIA GPU.

Each profile is validated against its declared feature set in `01-prd.md` §3 — e.g. confirming face recognition is genuinely disabled (not just slow) on Budget tier, per the graceful degradation principle.

---

## 3. Automated CI/CD Pipeline

The CI workflow executes automatically on every Pull Request:
1. **Linting & Formatting**: `eslint`, `prettier --check`, `tsc --noEmit`, `flake8`, `black --check`.
2. **Unit & Integration Suite**: `npm run test:ci` and `pytest`.
3. **API Contract Validation**: generated OpenAPI schema (from `06-api-spec.md`) diffed against the running backend to catch undocumented breaking changes.
4. **Dependency Vulnerability Scanning**: `npm audit` / `pip-audit` (or equivalent SCA tool) against all first-party services; build fails on new high/critical findings.
5. **Docker Build Verification**: Validates build process for all container images across the hardware-profile compose overrides defined in `08-deployment.md` §5.

---

## 4. Traceability

This document implements the blueprint's full Testing Strategy (all eight categories: unit, integration, E2E, AI evaluation, performance, reliability, security, hardware validation, plus CI). Performance targets trace to `02-srs.md` §4.1; security tests trace to `07-security.md`; reliability tests trace to `02-srs.md` §4.2 and the startup sequence in `08-deployment.md`.
