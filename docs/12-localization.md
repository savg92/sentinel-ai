# 12 - Dashboard Localization (EN + ES + DE, Implemented)

_UI surfaces only, EN default with ES + DE additive set (per `ADR-011-i18n.md`). The operator UI is now the forked Frigate web app (`web/`): Frigate's own catalogs live in `web/public/locales/{en,es,de}/` (namespaced JSON), and Sentinel-owned strings live in `web/src/sentinel/lib/locales/{en,es,de}.ts`, rendered through `web/src/sentinel/lib/i18n.ts` + `LocaleProvider` with a persisted manual switch. The retired standalone Next.js dashboard (`frontend/`) was removed in the web-fork cutover; its catalog below is retained as historical evidence for the i18n decision, not as a live file map._

## 1. Inventory method (retired Next.js UI — historical)

The catalog in §2 was built by reading every `.tsx`/`.ts` file under the former `frontend/src` (23 files: 17 `app/` routes including `layout`, 4 components, 2 `lib` modules; Next.js 14.2.5, no i18n library in `frontend/package.json`) and recording each user-visible string with a `file:line` citation against that tree. `lib/` files are included only for UI-surfaced error strings (neither carries any — noted explicitly so a future implementer does not re-survey them). Backend code is excluded except `backend/src/auth/auth.service.ts:34` ("invalid credentials"), the single backend string that surfaces directly in the login UI. Code comments, `aria`-less structural attributes (except the `<html lang>` attribute, which a locale switch must update), URLs, and API paths are not localizable strings and are listed as surveyed-but-excluded where they could confuse an implementer. **All `frontend/src/...` citations below refer to a deleted tree; use them only to understand coverage, not to locate current strings.**

## 2. UI string catalog (historical — retired Next.js UI)

One row per string. Class values: nav, heading, label, action, status, error. Current EN text is quoted verbatim.

| # | Surface / file:line | Current EN text | Class |
|---|---|---|---|
| 1 | `frontend/src/app/page.tsx:13` | "Sentinel AI — Dashboard (M0)" | heading |
| 2 | `frontend/src/app/page.tsx:15` | "Health" | heading |
| 3 | `frontend/src/app/page.tsx:19` | "Realtime events" | heading |
| 4 | `frontend/src/app/page.tsx:23` | "Cameras" (nav link) | nav |
| 5 | `frontend/src/app/page.tsx:23` | "Zones" (nav link) | nav |
| 6 | `frontend/src/app/page.tsx:23` | "Rules" (nav link) | nav |
| 7 | `frontend/src/app/page.tsx:23` | "Events" (nav link) | nav |
| 8 | `frontend/src/app/page.tsx:23` | "Faces" (nav link) | nav |
| 9 | `frontend/src/app/page.tsx:23` | "Channels" (nav link) | nav |
| 10 | `frontend/src/app/page.tsx:23` | "Login" (nav link) | nav |
| 11 | `frontend/src/app/layout.tsx:4` | `<html lang="en">` (must follow the active locale) | status |
| 12 | `frontend/src/app/login/page.tsx:16` | "Logged in." | status |
| 13 | `frontend/src/app/login/page.tsx:18` | "Login failed ({status})." (interpolated HTTP status) | error |
| 14 | `frontend/src/app/login/page.tsx:24` | "Login" (page heading) | heading |
| 15 | `frontend/src/app/login/page.tsx:26` | "Username" (placeholder) | label |
| 16 | `frontend/src/app/login/page.tsx:27` | "Password" (placeholder) | label |
| 17 | `frontend/src/app/login/page.tsx:28` | "Login" (submit button) | action |
| 18 | `frontend/src/app/cameras/page.tsx:37` | "Cameras" | heading |
| 19 | `frontend/src/app/cameras/page.tsx:45` | "Add camera" | heading |
| 20 | `frontend/src/app/cameras/page.tsx:47` | "Name" (placeholder) | label |
| 21 | `frontend/src/app/cameras/page.tsx:48` | "rtsp://…" (placeholder) | label |
| 22 | `frontend/src/app/cameras/page.tsx:49` | "Add" (submit button) | action |
| 23 | `frontend/src/app/cameras/[id]/page.tsx:9` | "Camera {id}" (interpolated camera id) | heading |
| 24 | `frontend/src/app/cameras/[id]/page.tsx:15` | "Recordings playback (FR-API-04) proxies Frigate VOD for a time range — see API." | status |
| 25 | `frontend/src/app/events/page.tsx:17` | "Events" | heading |
| 26 | `frontend/src/components/HealthWidget.tsx:2` | "Health: connecting…" | status |
| 27 | `frontend/src/components/EventTimeline.tsx:4` | "No events yet — waiting for Frigate detections." | status |
| 28 | `frontend/src/components/EventTimeline.tsx:9` | "{objectType} @ {cameraId} — score {threatScore} ({startTime})" (timeline row template) | status |
| 29 | `frontend/src/components/WebRTCPlayer.tsx:9` | "Camera {cameraId} (MJPEG fallback)" (image alt text) | label |
| 30 | `backend/src/auth/auth.service.ts:34` | "invalid credentials" (UI-surfaced on login failure) | error |
| 31 | `frontend/src/app/zones/page.tsx:67` | "Zones (FR-RES-01)" | heading |
| 32 | `frontend/src/app/zones/page.tsx:80` | "Delete" (zone row) | action |
| 33 | `frontend/src/app/zones/page.tsx:84` | "New zone — name it after the Frigate zone to link multipliers" | heading |
| 34 | `frontend/src/app/zones/page.tsx:86` | "Zone name (e.g. Front Porch)" (placeholder) | label |
| 35 | `frontend/src/app/zones/page.tsx:87` | "Threat multiplier" (placeholder) | label |
| 36 | `frontend/src/app/zones/page.tsx:89` | "Create zone" | action |
| 37 | `frontend/src/app/rules/page.tsx:92` | "Rules (FR-RES-02)" | heading |
| 38 | `frontend/src/app/rules/page.tsx:98` | "Disable" / "Enable" (rule toggle) | action |
| 39 | `frontend/src/app/rules/page.tsx:99` | "Delete" (rule row) | action |
| 40 | `frontend/src/app/rules/page.tsx:103` | "New rule" | heading |
| 41 | `frontend/src/app/rules/page.tsx:105` | "Rule name" (placeholder) | label |
| 42 | `frontend/src/app/rules/page.tsx:107-111` | "person" / "car" / "dog" / "cat" / "any (*)" (object-type options) | label |
| 43 | `frontend/src/app/rules/page.tsx:114` | "All cameras" (option) | label |
| 44 | `frontend/src/app/rules/page.tsx:120` | "All zones" (option) | label |
| 45 | `frontend/src/app/rules/page.tsx:127` | "Min score" (placeholder) | label |
| 46 | `frontend/src/app/rules/page.tsx:128` | "Create rule" | action |
| 47 | `frontend/src/app/faces/page.tsx:40` | "Face profiles (FR-FRS-05)" | heading |
| 48 | `frontend/src/app/faces/page.tsx:41` | "Review queue" (nav link) | nav |
| 49 | `frontend/src/app/faces/page.tsx:45` | "{name} ({role}/{tier}) — {visits} visits" (profile row template) | status |
| 50 | `frontend/src/app/faces/page.tsx:49` | "New profile" | heading |
| 51 | `frontend/src/app/faces/page.tsx:51` | "Name" (placeholder) | label |
| 52 | `frontend/src/app/faces/page.tsx:54` | identity-tier option values ("family" / "friend" / "service" / "unknown" / "visitor") | label |
| 53 | `frontend/src/app/faces/page.tsx:57` | "Create" | action |
| 54 | `frontend/src/app/faces/review/page.tsx:44` | "Review queue (US-05)" | heading |
| 55 | `frontend/src/app/faces/review/page.tsx:45` | "Nothing awaiting review." | status |
| 56 | `frontend/src/app/faces/review/page.tsx:51` | "Assign to…" (option) | label |
| 57 | `frontend/src/app/faces/review/page.tsx:56` | "Reject" | action |
| 58 | `frontend/src/app/faces/[id]/page.tsx:52` | "Loading profile…" | status |
| 59 | `frontend/src/app/faces/[id]/page.tsx:57` | "First seen: {first} \| Last seen: {last} \| Visits: {count}" (template) | status |
| 60 | `frontend/src/app/faces/[id]/page.tsx:58` | "Enroll photo (FR-FRS-05)" | heading |
| 61 | `frontend/src/app/faces/[id]/page.tsx:61` | "Upload + enroll" | action |
| 62 | `frontend/src/app/faces/[id]/page.tsx:64` | "Recent recognitions" | heading |
| 63 | `frontend/src/app/channels/page.tsx:37` | "Notification channels (FR-NFS-02)" | heading |
| 64 | `frontend/src/app/channels/page.tsx:38` | "Channel credentials are configured server-side (secrets + channel config JSON); this page only toggles and test-sends." | status |
| 65 | `frontend/src/app/channels/page.tsx:43` | "Disable" / "Enable" (channel toggle) | action |
| 66 | `frontend/src/app/channels/page.tsx:44` | "Test send" | action |
| 67 | `frontend/src/app/events/[id]/page.tsx:45` | "Loading event…" | status |
| 68 | `frontend/src/app/events/[id]/page.tsx:49` | "Event {id}" (heading) | heading |
| 69 | `frontend/src/app/events/[id]/page.tsx:51` | "Threat breakdown" | heading |
| 70 | `frontend/src/app/events/[id]/page.tsx:53` | "Behavior" | heading |
| 71 | `frontend/src/app/events/[id]/page.tsx:55` | "No behavior analysis yet." | status |
| 72 | `frontend/src/app/events/[id]/page.tsx:63` | "Rule matches" | heading |
| 73 | `frontend/src/app/events/[id]/page.tsx:65` | "No rules matched." | status |
| 74 | `frontend/src/app/events/[id]/page.tsx:73` | "Bookmark recording" | action |
| 75 | `frontend/src/components/ZoneEditor.tsx:54` | "Undo point" | action |
| 76 | `frontend/src/components/ZoneEditor.tsx:55` | "Clear" | action |
| 77 | `frontend/src/components/ZoneEditor.tsx:56` | "{n} point(s) — click to add, 3+ to close" | status |
| 78 | `frontend/src/app/faces/[id]/page.tsx:48` | "Enrolled." / "Enroll failed ({status})." | status / error |
| 79 | `frontend/src/app/channels/page.tsx:42` | "{channel} — {state} (threshold {threshold}, {cfg})" with "enabled"/"disabled", "configured"/"not configured" | status |
| 80 | `frontend/src/app/events/[id]/page.tsx:42` | "Bookmarked — exempt from retention pruning." / "Bookmark failed ({status})." | status / error |
| 81 | `frontend/src/app/events/[id]/page.tsx:60` | "{type} — dwell {dwell}s, {cross} crossings ({at})" | status |
| 82 | `frontend/src/app/login/page.tsx` (MFA step) | Two-factor code prompt, 6-digit placeholder, verify action, mapped "Invalid credentials." | label / action / error |
| 83 | `frontend/src/app/rules/page.tsx:107` | "doorbell" (object-type option) | label |
| 84 | `frontend/src/app/cameras/page.tsx` (source select) | Source label + RTSP/ONVIF/USB/thermal options | label |
| 85 | `frontend/src/app/cameras/[id]/page.tsx` (PTZ pad) | PTZ title + Up/Down/Left/Right/Stop actions | heading / action |
| 86 | `frontend/src/app/page.tsx` (site field) | Site ID label + site id placeholder | label |
| 87 | `frontend/src/app/analytics/page.tsx` | Title, totals, trend/by-camera/zone headings + row templates, empty state | heading / status |
| 88 | `frontend/src/app/users/page.tsx` | Title, role set/remove, user delete, MFA reset, invite form + placeholders, empty memberships | heading / action / label |
| 89 | `frontend/src/app/mfa/page.tsx` | Title, status lines, setup/secret/URL labels, enable/disable | heading / status / action / label |
| 90 | `frontend/src/app/audit/page.tsx` | Title, filter placeholders, apply/verify, chain verdicts, empty state | heading / label / action / status |
| 91 | `frontend/src/app/channels/page.tsx` (config form) | Threshold, save, config-JSON placeholder, locale label | label / action |
| 92 | `frontend/src/app/cameras/[id]/page.tsx` (preset + ONVIF) | Preset placeholder + go action; ONVIF title, host/user/pass placeholders, save | heading / action / label |
| 93 | `frontend/src/app/page.tsx` (nav) | Analytics/Users/Audit/Two-factor links | nav |
| 94 | `frontend/src/components/AppShell.tsx` (sidebar) | Dashboard nav, active-site label, auto-select (single site) or switcher + required banner (multi-site), language switch, logout | nav / label / action |
| 95 | `frontend/src/app/watch/page.tsx` + `watch/[id]/page.tsx` | Multicamera grid + single live view with picture-in-picture control | heading / action |
| — | `frontend/src/lib/api.ts` | surveyed: no UI strings (comments only) | — |
| — | `frontend/src/lib/socket.ts` | surveyed: no UI strings (comments only) | — |

## 3. Locale strategy (implemented)

The exact set is EN (default) + ES + DE — additive rollout, no EN string removed, no fourth language implied. The combined UI negotiates the initial locale from the browser (best match against `en`/`es`/`de`, fallback to EN) and offers a persisted per-user manual switch that overrides detection. Frigate's locale selection and Sentinel's `LocaleProvider` (`web/src/sentinel/lib/i18n.ts`, store key `sentinel-locale`) coexist on the same page. Locale state stays in the UI; the API stays locale-neutral (`03-architecture.md` §2.12). Outbound alert headlines render per channel `locale` (`en`/`es`/`de`, default `en`) via backend templates (`06-api-spec.md` §1.7).

## 4. Key and format conventions (implemented)

Frigate namespaces its JSON catalogs by surface (`common`, `components/*`, `views/*`, `config/*`); Sentinel keeps a flat namespaced set (`nav.*`, `auth.*`, `mfa.*`, `site.*`, `events.*`, `cameras.*`, `faces.*`, `rules.*`, `analytics.*`, `audit.*`) under `web/src/sentinel/lib/locales`. Dynamic values use ICU-style interpolation (never string concatenation). Dates, numbers, and threat scores render via locale-aware formatting (`Intl.DateTimeFormat` / `Intl.NumberFormat` with the active locale); the `<html lang>` attribute follows the active locale for assistive technology. A missing key falls back to EN and never renders blank (`NFR-LOC-02`); the manual switch applies without data loss or relogin (`NFR-LOC-01`).
