# ADR-008: Local-First Philosophy & Outbound Service Isolation

- **Status**: Accepted
- **Date**: 2026-08-02
- **Deciders**: Solo Developer / Project Maintainer (per `00-project-charter.md` §10)

---

## 1. Context and Problem Statement

Many smart home platforms depend on cloud APIs to function, leading to vulnerabilities during ISP outages, subscription lock-in, and privacy exposure — the video and behavioral data those platforms process is inherently sensitive, and routing it through a third party for the platform to function at all is a trust assumption this project explicitly rejects. This ADR is the philosophical root that `07-security.md` §1's "Local-First, Opt-In Egress" framing is derived from directly.

---

## 2. Considered Options

1. **Option A**: Fully cloud-dependent architecture (detection, storage, or rule evaluation requires a cloud service to function) — the pattern most commercial smart-home security products follow.
2. **Option B**: Hybrid — core functions work locally, but some *significant* features (e.g. face recognition, advanced analytics) are cloud-only or cloud-preferred, with local execution as a degraded fallback.
3. **Option C**: Strict local-first for all core functions, with a narrow, explicit, user-initiated set of optional outbound integrations — nothing required, nothing silent.

### Why Options A and B Were Rejected
- **Option A** was rejected outright — it is the exact pattern the charter's Non-Goals section defines Sentinel AI against ("not a cloud surveillance platform... not dependent on internet access").
- **Option B** was rejected because "cloud-preferred with local fallback" tends to erode into "cloud-required" over a product's lifetime as the local path receives less investment — and more immediately, it would mean video or embedding data leaves the network for a *core* feature (e.g. face recognition), not an optional one, which directly contradicts Privacy First. Note that face recognition tiering by hardware profile (ADR-005) already achieves the practical goal Option B is tempting for — better accuracy on better hardware — without ever sending data off-network.

---

## 3. Decision Outcome

**Chosen Strategy**: **Local-First for all core functions, with a narrow, explicit, opt-in set of outbound integrations.**

### Rules & Enforcements
1. All video ingestion, storage, AI inferencing, automation rules, and web administration must function completely without active WAN access, once deployed — this is an *operational* guarantee (NFR-REL-01), not a claim that the system never touches the internet at any point in its lifecycle (see §4, "Initial Setup Is Not Operation").
2. Internet access is restricted to optional outbound channels explicitly configured by the user: **Telegram, SMTP email, and push notifications** (current channels per `01-prd.md` §5.4), plus optional remote access (see §4 — scope not yet defined elsewhere in this doc set).
3. No remote ping, telemetry, or external font/script dependencies exist within container builds (`07-security.md` §6.1).
4. Automatic background updates (Watchtower) are disabled by default (`08-deployment.md` §7) — the system does not silently phone home for updates any more than it silently phones home for anything else; updates are a deliberate, visible action.

---

## 4. Negatives / Accepted Risks

- **Initial Setup Is Not Operation**: this ADR's "local-first" guarantee applies to the *running* system, not to deployment itself. Pulling Docker images and downloading AI model weights (InsightFace/ArcFace, per `07-security.md` §6.2) requires internet access once, at setup or update time. This is a reasonable and common exception for self-hosted software, but it should be stated precisely rather than implied away — a user setting up Sentinel AI for the first time on an air-gapped network would need to pre-stage images and models manually.
- **"Remote access" is named but not yet specified anywhere in this document set.** The blueprint and charter both list it as a second optional internet-dependent feature alongside notifications, but no document — not the SRS, architecture, API spec, or deployment doc — defines what it actually is (VPN tunnel? cloud relay? user-managed port forwarding + dynamic DNS?). This ADR names the gap explicitly rather than letting "remote access" remain a vague aspiration referenced by multiple documents with no owner. Resolving this is a prerequisite for Milestone 4's public API work, and arguably should be its own ADR once scoped.
- **Opt-in integrations still carry residual exposure**: even though notification channels are optional and user-configured, once enabled they are, by definition, an outbound data path (a snapshot image, an event description). This is an accepted and disclosed trade-off (per Privacy First's "explicitly opt-in with full transparency"), not a contradiction of local-first — but it's worth being precise that "opt-in" means "consented to," not "risk-free."

---

## 5. Consequences

- `02-srs.md` NFR-REL-01 ("must operate 24/7 without internet access") is the direct, testable expression of this ADR; `09-testing.md` §2.6 validates it via internet-disconnect reliability testing.
- `07-security.md` §1's entire "Local-First, Opt-In Egress" framing — including the LAN/WAN trust-boundary diagram — is inherited from this decision rather than independently derived.
- `08-deployment.md`'s choice to disable Watchtower by default (§7) and to keep Frigate's own UI unexposed (ADR-001) both trace back to this ADR's spirit of visible, deliberate, non-silent system behavior.
- A future ADR should formally scope "remote access" once it moves from named-aspiration to actual design work, rather than continuing to reference it without definition.

---

## 6. Traceability

This is the foundational decision behind `07-security.md` §1 and §6, `02-srs.md` NFR-REL-01 and NFR-SEC-06, `01-prd.md` NFR-01/NFR-02, and `08-deployment.md` §7 (Update Strategy). ADR-005 (hardware profiles) is the mechanism that resolves the "better accuracy needs more compute" pressure that might otherwise tempt a future maintainer toward Option B above.