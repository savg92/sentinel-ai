# ADR-012: In-Process Channel Plugin SDK (No Dynamic Loading)

- **Status**: Accepted
- **Date**: 2026-09-12
- **Deciders**: Solo Developer / Project Maintainer (per `00-project-charter.md` §10)

---

## 1. Context and Problem Statement

Milestone 4 promises a plugin extension SDK alongside the public REST API (`10-roadmap.md` M4). The notification subsystem already grows by channels (M1 core: telegram/email/push; M4: sms/discord/slack/mqtt/webhook) behind a common interface (`NotificationsService.send`), but nothing formalizes what a channel plugin IS: adding the ninth channel today means editing the service's dispatch chain by tribal knowledge, with no registry, no config contract, and no validation before send time. A solo local-first maintainer needs the smallest SDK that makes channels genuinely pluggable without importing the failure modes of dynamic module loading (untrusted code execution, version skew, sandbox escapes).

## 2. Considered Options

**A. In-process registry with a typed `ChannelPlugin` interface, no dynamic loading (chosen).** A `PluginRegistry` maps channel names to descriptors (`requiredConfig` keys + sender). Built-in channels register at startup; a future channel is a new descriptor plus a sender function, reviewed and compiled in like any other change. `configure()` validates required keys up front instead of failing at send time. This matches the project's extend-don't-replace ethos at its own scale: the registry is ~60 lines, fully type-checked, and testable without a broker.

**B. Dynamic loading of external plugin packages at runtime — executed with operator-consent trust.** `PluginRegistry.loadFromDir()` imports `*.plugin.js` descriptors at startup (`PLUGINS_DIR`, default `plugins/`); placement is enablement through reviewed change control like any backend dependency — no sandbox theater, no signature PKI. One bad file logs and skips without blocking the rest. Reopening this ADR is required only for breaking `ChannelPlugin` changes or an untrusted-code threat model.

**C. Framework adoption (NestJS dynamic modules per channel, or a DI-based plugin system) (rejected).** Heavier than the problem: 8 channel senders differ by one HTTP call each. A data-driven registry covers them; DI ceremony would obscure the dispatch path the on-call maintainer (one person) must debug at 3am.

**D. SDK as docs-only with no registry (rejected).** Repeats the pre-ADR state: an interface described but not enforced. The registry IS the enforcement — `configure()` rejects unknown channels and incomplete configs today.

## 3. Decision

- `backend/src/plugins/plugins.module.ts` owns the `ChannelPlugin` descriptor (`name`, `requiredConfig: string[]`, `optionalConfig?: string[]`, `sender`) and the `PluginRegistry` (register/get/list/names/validate).
- `NotificationsService` builds its registry from the 8 built-in descriptors at construction; `configure()` validates via the registry (unknown channel and missing-key errors at config time); `channels()` exposes each channel's `requiredConfig` so UIs render config forms without hardcoding.
- Interface stability rule: adding a channel is additive (new descriptor); changing `ChannelPlugin` fields or `NotifyJob` reopens this ADR.
- The public REST surface stays the versioned `/api/v1` API (`main.ts` global prefix); no separate versioning scheme is introduced.

## 4. Negatives

- No hot-plug: a new channel ships with the backend image, not as a drop-in. Acceptable — the operator updates one Compose image either way.
- The registry does not sandbox senders; a buggy sender can slow the notify loop. Mitigated by per-channel try/catch in `notify()` (pre-existing, FR-NFS-04) — one channel's failure never blocks the others.

## 5. Consequences

- **Reopening rule**: dynamic loading, sandboxing, or a breaking `ChannelPlugin` change reopens this ADR.
- **Forward pointers**: `06-api-spec.md` §1.7 documents the registry-backed config contract; `10-roadmap.md` M4 marks the SDK landed.

## 6. Traceability

- `02-srs.md` FR-NFS-04 (independently-failing channel plugins) — now backed by the registry.
- `06-api-spec.md` §1.7 — channel config contract (`requiredConfig`, config-time validation).
- `10-roadmap.md` M4 — plugin extension SDK checkbox.
- Prior art: ADR-009/ADR-010/ADR-011 (spec-first, then enforce).
