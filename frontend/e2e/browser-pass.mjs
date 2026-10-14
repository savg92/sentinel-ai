import { chromium } from 'playwright-core';
import fs from 'fs';
import crypto from 'crypto';

const BASE = process.env.E2E_BASE ?? 'http://127.0.0.1:13001';
const API = process.env.E2E_API ?? 'http://127.0.0.1:13000/api/v1';
const SHOTS = `${process.env.E2E_SHOTS ?? '/tmp/sentinel-shots'}/`;
const E2E_USER = process.env.E2E_USER ?? 'admin';
const E2E_PASS = process.env.E2E_PASS ?? '';
const E2E_SITE = process.env.E2E_SITE ?? '00000000-0000-0000-0000-000000000001';
const TS = Date.now();
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

function totp(secretB32, atMs = Date.now()) {
  const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const ch of secretB32) {
    const i = B32.indexOf(ch);
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  const key = Buffer.from(bytes);
  const counter = Math.floor(atMs / 1000 / 30);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = crypto.createHmac('sha1', key).update(msg).digest();
  const o = mac[mac.length - 1] & 0x0f;
  const code = ((mac[o] & 0x7f) << 24) | (mac[o + 1] << 16) | (mac[o + 2] << 8) | mac[o + 3];
  return String(code % 10 ** 6).padStart(6, '0');
}

const api = async (token, method, path, body) => {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'X-Site-ID': E2E_SITE },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: res.ok ? await res.json().catch(() => null) : null };
};

const browser = await chromium.launch();
const page = await browser.newPage();

// Login is throttled at 5/min/IP: on 429, wait out the window once and
// retry. Anything else failing twice is a real failure. Handles mandatory
// MFA enforcement: a setup stop (secret shown) enrolls inline; an
// mfaRequired stop (already enrolled) verifies with the last seen secret.
// enrollSecret persists across stops within a run — W9's second login
// reuses the secret captured by its first login.
let enrollSecret = '';
async function submitCredentials() {
  await page.fill('#username', E2E_USER);
  await page.fill('#password', E2E_PASS);
  await page.click('button[type="submit"]');
  // Wait for whichever stop the backend chose: direct entry, or the MFA
  // form (setup with secret, or verify-only). Fixed sleeps race the render.
  await page
    .waitForFunction(() => window.location.pathname === '/' || !!document.querySelector('#mfa'), null, { timeout: 10000 })
    .catch(() => null);
  if (new URL(page.url()).pathname === '/') return true;
  if (!(await page.$('#mfa'))) return false; // e.g. 429 / invalid — caller decides
  // Setup stop shows the fresh secret in a <code>; an mfaRequired stop
  // shows none — fall back to the secret captured by an earlier stop.
  const codes = await page.$$('code');
  if (codes.length > 0) {
    const s = ((await codes[0].textContent()) ?? '').trim();
    if (s) enrollSecret = s;
  }
  if (enrollSecret) {
    await page.fill('#mfa', totp(enrollSecret));
    await page.click('button[type="submit"]');
    await page.waitForURL(`${BASE}/`, { timeout: 15000 }).catch(() => null);
    return new URL(page.url()).pathname === '/';
  }
  return false;
}

async function robustLogin() {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await page.goto(`${BASE}/login`);
    await page.evaluate((site) => localStorage.setItem('sentinel-site', site), E2E_SITE);
    if (await submitCredentials()) return true;
    const msg = await page.textContent('main').catch(() => '');
    if (!msg.includes('429')) return false;
    await page.waitForTimeout(65000);
  }
  return new URL(page.url()).pathname === '/';
}

async function uiLogin() {
  return robustLogin();
}

async function apiLogin() {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const r = await page.evaluate(
      async ({ apiBase, user, pass }) => {
        const res = await fetch(`${apiBase}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: user, password: pass }),
        });
        return { status: res.status, body: await res.json().catch(() => null) };
      },
      { apiBase: API, user: E2E_USER, pass: E2E_PASS },
    );
    if (r.status !== 429) return r.body;
    await page.waitForTimeout(65000);
  }
  return null;
}

// ── W0. UI login ──────────────────────────────────────────────
check('W0 login submits and redirects to dashboard', await uiLogin());
const token = await page.evaluate(() => localStorage.getItem('sentinel-token'));
check('W0 session token persisted', !!token);

// ── W1. Onboarding: camera → zone → rule ─────────────────────
await page.goto(`${BASE}/cameras`);
await page.click('#cameras-add-toggle');
await page.fill('input[placeholder="Name"]', `e2e-cam-${TS}`);
await page.fill('input[placeholder^="rtsp"]', 'rtsp://e2e/stream');
await page.click('button[type="submit"]');
await page.waitForFunction((t) => document.body.innerText.includes(t), `e2e-cam-${TS}`, { timeout: 10000 }).catch(() => null);
check('W1 camera created in UI', (await page.textContent('main')).includes(`e2e-cam-${TS}`));
const cams = (await api(token, 'GET', '/cameras')).json ?? [];
const cam = cams.find((c) => c.name === `e2e-cam-${TS}`);
check('W1 camera visible via API', !!cam);

// ── W1b. Camera edit + delete in UI (isolated second camera) ──
const ecam = `e2e-camedit-${TS}`;
await page.goto(`${BASE}/cameras`);
await page.click('#cameras-add-toggle');
await page.fill('input[placeholder="Name"]', ecam);
await page.fill('input[placeholder^="rtsp"]', 'rtsp://e2e/edit');
await page.click('button[type="submit"]');
await page.waitForFunction((t) => document.body.innerText.includes(t), ecam, { timeout: 10000 }).catch(() => null);
check('W1b second camera created', (await page.textContent('main')).includes(ecam));
await page.locator('li', { hasText: ecam }).locator('button:has-text("Edit")').click();
await page.fill('input[id^="edit-name-"]', `${ecam}-renamed`);
await page.locator('li', { hasText: ecam }).locator('button[type="submit"]').click();
await page.waitForFunction((t) => document.body.innerText.includes(t), `${ecam}-renamed`, { timeout: 10000 }).catch(() => null);
check('W1b camera renamed in UI', (await page.textContent('main')).includes(`${ecam}-renamed`));
await page.locator('li', { hasText: `${ecam}-renamed` }).locator('button:has-text("Delete")').click();
await page.locator('li', { hasText: `${ecam}-renamed` }).locator('button:has-text("Confirm delete")').click();
await page.waitForFunction((t) => !document.body.innerText.includes(t), `${ecam}-renamed`, { timeout: 10000 }).catch(() => null);
check('W1b camera deleted in UI', !(await page.textContent('main')).includes(`${ecam}-renamed`));

await page.goto(`${BASE}/zones`);
await page.waitForTimeout(1000);
await page.fill('input[placeholder^="Zone name"]', `e2e-zone-${TS}`);
const canvas = await page.$('canvas');
if (canvas) {
  for (const [x, y] of [[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8]]) {
    // Re-aim every click: async list loads shift layout, and low corners
    // may sit below the fold (raw mouse events do not auto-scroll).
    await canvas.scrollIntoViewIfNeeded();
    const box = await canvas.boundingBox();
    await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
    await page.waitForTimeout(150);
  }
  // Double-click closes the shape (green stroke + closed badge).
  const closeBox = await canvas.boundingBox();
  await page.mouse.dblclick(closeBox.x + closeBox.width * 0.5, closeBox.y + closeBox.height * 0.5);
  await page.waitForTimeout(400);
}
check('W1 zone closes on double-click', (await page.$$('button:has-text("Reopen"), button:has-text("Reabrir"), button:has-text("Erneut öffnen")')).length > 0);
await page.click('button[type="submit"]');
await page.waitForTimeout(1000);
check('W1 zone created on drawn polygon', (await page.textContent('main')).includes(`e2e-zone-${TS}`));

await page.goto(`${BASE}/rules`);
await page.fill('input[placeholder="Rule name"]', `e2e-rule-${TS}`);
await page.click('button[type="submit"]');
await page.waitForFunction((t) => document.body.innerText.includes(t), `e2e-rule-${TS}`, { timeout: 10000 }).catch(() => null);
check('W1 rule created in UI', (await page.textContent('main')).includes(`e2e-rule-${TS}`));

// ── W2. Detection loop: MQTT → event → detail → bookmark → analytics ──
let evtId = null;
try {
  const { connect } = await import('/Users/savg/src/sentinel-ai/backend/node_modules/mqtt/build/index.js');
  const mqttUrl = fs.readFileSync('/Users/savg/src/sentinel-ai/secrets/mqtt_url.txt', 'utf8').trim();
  const url = new URL(mqttUrl);
  const mc = connect({ host: '127.0.0.1', port: 11883, username: decodeURIComponent(url.username), password: decodeURIComponent(url.password) });
  await new Promise((resolve, reject) => {
    mc.on('connect', resolve);
    mc.on('error', reject);
  });
  evtId = `e2e-evt-${TS}`;
  await new Promise((resolve) => {
    mc.publish('frigate/events', JSON.stringify({ type: 'new', after: { id: evtId, camera: `e2e-cam-${TS}`, label: 'person', box: [0.4, 0.4, 0.2, 0.2], current_zones: [`e2e-zone-${TS}`] } }), resolve);
  });
  mc.end();
  check('W2 synthetic detection published', true);
} catch (err) {
  check('W2 synthetic detection published', false, String(err).slice(0, 120));
}
await page.goto(`${BASE}/events`);
await page.waitForFunction(() => !document.body.innerText.includes('No events yet'), null, { timeout: 20000 }).catch(() => null);
const eventsBody = await page.textContent('main');
check('W2 event appears in timeline', eventsBody.includes('person'));
const listed = (await api(token, 'GET', '/events')).json ?? [];
const evt = listed.find((e) => e.eventId === evtId) ?? listed[0];
if (evt) {
  await page.goto(`${BASE}/events/${evt.eventId}`);
  await page.waitForTimeout(1500);
  const detail = await page.textContent('main');
  check('W2 event detail shows breakdown', detail.includes('Threat breakdown') && detail.includes('B_obj'));
  await page.click('button:has-text("Bookmark recording")');
  await page.waitForTimeout(800);
  check('W2 bookmark acknowledged', (await page.textContent('main')).includes('Bookmarked'));
} else {
  check('W2 event detail shows breakdown', false, 'no event found');
  check('W2 bookmark acknowledged', false, 'no event found');
}
await page.goto(`${BASE}/analytics`);
await page.waitForTimeout(1500);
check('W2 analytics reflects the event', (await page.textContent('main')).includes('person') || (await page.textContent('main')).includes('1 events'));

// ── W3. Identity: profile → enroll (graceful) → review ───────
await page.goto(`${BASE}/faces`);
await page.fill('input[placeholder="Name"]', `e2e-face-${TS}`);
await page.click('button[type="submit"]');
await page.waitForFunction((t) => document.body.innerText.includes(t), `e2e-face-${TS}`, { timeout: 10000 }).catch(() => null);
check('W3 face profile created', (await page.textContent('main')).includes(`e2e-face-${TS}`));
const profiles = (await api(token, 'GET', '/faces/profiles')).json ?? [];
const profile = profiles.find((p) => p.name === `e2e-face-${TS}`);
if (profile) {
  await page.goto(`${BASE}/faces/${profile.id}`);
  await page.waitForTimeout(1500);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await page.setInputFiles('input[type="file"]', { name: 'blank.png', mimeType: 'image/png', buffer: png });
  await page.click('button[type="submit"]');
  await page.waitForTimeout(3000);
  const enrollMsg = await page.textContent('main');
  check('W3 enroll handled gracefully', enrollMsg.includes('Enrolled') || enrollMsg.includes('Enroll failed') || enrollMsg.includes('no face'));
} else {
  check('W3 enroll handled gracefully', false, 'profile missing');
}
await page.goto(`${BASE}/faces/review`);
await page.waitForTimeout(1500);
check('W3 review queue renders', (await page.textContent('main')).includes('Review queue'));

// ── W4. Channels: validation then save ───────────────────────
await page.goto(`${BASE}/channels`);
await page.waitForTimeout(1500);
const saveButtons = await page.$$('button:has-text("Save")');
const configInputs = await page.$$('input[placeholder^="config JSON"]');
if (saveButtons.length > 0 && configInputs.length > 0) {
  await configInputs[0].fill('{bad json');
  await saveButtons[0].click();
  await page.waitForTimeout(500);
  check('W4 invalid JSON rejected client-side', (await page.textContent('main')).includes('invalid JSON'));
  await configInputs[0].fill('');
  const thresholdInputs = await page.$$('input[placeholder="Threshold"]');
  if (thresholdInputs.length > 0) {
    await thresholdInputs[0].fill('80');
    await saveButtons[0].click();
    await page.waitForTimeout(1000);
    check('W4 threshold saved', (await page.textContent('main')).includes('OK'));
  }
} else {
  check('W4 invalid JSON rejected client-side', false, 'no channel form');
}

// ── W5. Users: create → role → roster → remove → delete ──────
const uname = `e2e-user-${TS}`;
await page.goto(`${BASE}/users`);
await page.fill('#new-username', uname);
await page.fill('#new-password', 'e2e-Password-1');
await page.click('form button[type="submit"]');
await page.waitForFunction((t) => document.body.innerText.includes(t), uname, { timeout: 10000 }).catch(() => null);
check('W5 user created in UI', (await page.textContent('main')).includes(uname));
const roster = (await api(token, 'GET', '/users')).json ?? [];
const created = roster.find((u) => u.username === uname);
check('W5 user visible via API', !!created);
if (created) {
  const setRole = await api(token, 'PUT', `/users/sites/${E2E_SITE}/members/${created.id}`, { rbacRole: 'Viewer' });
  check('W5 membership granted', setRole.status === 200);
  const delMember = await api(token, 'DELETE', `/users/sites/${E2E_SITE}/members/${created.id}`);
  check('W5 membership removed', delMember.status === 200);
  const delUser = await api(token, 'DELETE', `/users/${created.id}`);
  check('W5 user deleted', delUser.status === 200);
}

// ── W6. MFA roundtrip (enable → disable, always leaves admin clean) ──
// Proof of clean state: a plain password login afterwards must NOT stop
// with mfaRequired. Under enforcement (MFA_ENFORCE=true) a clean account
// gets mfaSetupRequired; with enforcement off it gets an access token.
// Either proves no stale enrollment; mfaRequired proves the opposite.
let mfaOk = false;
try {
  await page.goto(`${BASE}/mfa`);
  await page.click('button:has-text("Start setup")');
  await page.waitForFunction(() => document.body.innerText.includes('Secret'), null, { timeout: 10000 });
  const secret = await page.textContent('code');
  const code = totp(secret.trim().split(/\s+/)[0]);
  await page.fill('#mfa-code', code);
  await page.click('button:has-text("Enable")');
  await page.waitForTimeout(1000);
  const code2 = totp(secret.trim().split(/\s+/)[0]);
  await page.fill('#mfa-code', code2);
  await page.click('button:has-text("Disable")');
  await page.waitForTimeout(1000);
  const relogin = await apiLogin();
  mfaOk = !!relogin && !relogin.mfaRequired && (!!relogin.accessToken || !!relogin.mfaSetupRequired);
} catch (err) {
  mfaOk = false;
}
check('W6 MFA enable→disable roundtrip (admin proven clean)', mfaOk);

// ── W7. Audit verify + locale ────────────────────────────────
await page.goto(`${BASE}/audit`);
await page.click('button:has-text("Verify chain")');
await page.waitForFunction(() => document.body.innerText.includes('Chain intact'), null, { timeout: 10000 }).catch(() => null);
check('W7 audit chain verifies in UI', (await page.textContent('main')).includes('Chain intact'));

await page.goto(`${BASE}/analytics`);
await page.selectOption('label select', 'es').catch(() => null);
await page.waitForTimeout(800);
const esBody = await page.textContent('main');
check('W7 locale switch renders Spanish', esBody.includes('Analíticas'), esBody.slice(0, 80));
await page.screenshot({ path: `${SHOTS}/analytics-es.png` });

// ── W8. Logout returns to login and drops the session ────────
await page.goto(`${BASE}/`);
await page.click('aside button:has-text("Log out"), aside button:has-text("Cerrar sesión"), aside button:has-text("Abmelden")');
await page.waitForURL(`${BASE}/login`, { timeout: 10000 }).catch(() => null);
check('W8 logout redirects to login', new URL(page.url()).pathname === '/login');
check('W8 session token cleared', (await page.evaluate(() => localStorage.getItem('sentinel-token'))) === null);

// ── W9. Expired session logs out instead of stranding pages ──
await page.goto(`${BASE}/login`);
// W7 left the UI in Spanish — switch back (proves the reverse direction too).
await page.selectOption('label select', 'en').catch(() => null);
await page.waitForTimeout(800);
// Enrollment-aware: admin is clean after W6, so this login enrolls (W0-style).
check('W9 login after logout', await robustLogin());
await page.evaluate(() => localStorage.setItem('sentinel-token', 'garbage-token'));
// Drop the refresh cookie too: otherwise the backend silently refreshes and
// there is no expiry to handle. True expired session = both tokens dead.
await page.context().clearCookies();
await page.goto(`${BASE}/events`);
await page.waitForURL(`${BASE}/login`, { timeout: 10000 }).catch(() => null);
check('W9 expired session redirects to login', new URL(page.url()).pathname === '/login');
check('W9 stale token cleared on expiry', (await page.evaluate(() => localStorage.getItem('sentinel-token'))) === null);
// Restore the session the expiry test wiped. Admin is enrolled now (first
// W9 login enrolled), so this is an mfaRequired stop verified with the
// secret captured above — no new enrollment.
check('W9 re-login works after expiry logout', await robustLogin());
// Leave admin clean for the next run: disable the enrollment W9 created.
// Verified (not best-effort): a silent disable failure once poisoned a later
// run with a stale-enrollment login stop, so this fails loudly instead.
if (enrollSecret) {
  await page.goto(`${BASE}/mfa`);
  await page.waitForTimeout(1000);
  await page.fill('#mfa-code', totp(enrollSecret));
  await page.click('button:has-text("Disable")');
  await page.waitForTimeout(1000);
  const freshToken = await page.evaluate(() => localStorage.getItem('sentinel-token'));
  const st = await api(freshToken, 'GET', '/auth/mfa/status');
  check('W9 admin MFA disabled for next run', st.json?.mfaEnabled === false);
}

// ── W10. Watch: grid + detail + live contract ────────────────
await page.goto(`${BASE}/watch`);
await page.waitForTimeout(1500);
check('W10 watch grid renders', (await page.textContent('main')).includes('Watch live'));
if (cam?.id) {
  await page.goto(`${BASE}/watch/${cam.id}`);
  await page.waitForTimeout(2000);
  // Detail resolves the display name (not the raw-id fallback) — proves the
  // site-scoped camera lookup behind the player.
  check('W10 single view resolves camera name', (await page.textContent('main')).includes(cam.name));
  // Behavioral contract of the live path (mint → stream), evaluated in-page:
  // mint must succeed; the stream is 200-multipart for Frigate-backed
  // cameras and 400-graceful for others. e2e cameras have no Frigate
  // presence, so 400 here is CORRECT (route + scoping + lookup all live);
  // only 500/403/404/unreachable fail.
  const live = await page.evaluate(async ({ apiBase, site, id }) => {
    const token = localStorage.getItem('sentinel-token') ?? '';
    const m = await fetch(`${apiBase}/cameras/${id}/mjpeg-token`, {
      headers: { Authorization: `Bearer ${token}`, 'X-Site-ID': site },
    });
    if (!m.ok) return { mint: m.status };
    const { token: t } = await m.json();
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 5000);
    try {
      const s = await fetch(`${apiBase}/cameras/${id}/mjpeg?t=${encodeURIComponent(t)}`, { signal: ctl.signal });
      const ct = s.headers.get('content-type') ?? '';
      if (s.ok && s.body) {
        const reader = s.body.getReader();
        await reader.read().catch(() => null);
        reader.cancel().catch(() => null);
      } else {
        await s.arrayBuffer().catch(() => null);
      }
      return { mint: 200, stream: s.status, ct };
    } catch {
      return { mint: 200, stream: 'unreachable' };
    } finally {
      clearTimeout(timer);
    }
  }, { apiBase: API, site: E2E_SITE, id: cam.id });
  const liveOk =
    live.mint === 200 &&
    ((live.stream === 200 && String(live.ct).includes('multipart')) || live.stream === 400);
  check('W10 live contract (mint 200, stream 200-multipart or graceful 400)', liveOk, JSON.stringify(live).slice(0, 100));
} else {
  check('W10 single view resolves camera name', false, 'no camera from W1');
  check('W10 live contract (mint 200, stream 200-multipart or graceful 400)', false, 'no camera from W1');
}

// ── W11. Sites: create in UI, switch reloads scoped data ────
await page.goto(`${BASE}/users`);
await page.fill('#site-name', `e2e-site-${TS}`);
await page.locator('form', { has: page.locator('#site-name') }).locator('button[type="submit"]').click();
await page.waitForFunction((t) => document.body.innerText.includes(t), `e2e-site-${TS}`, { timeout: 10000 }).catch(() => null);
check('W11 site created in UI', (await page.textContent('main')).includes(`e2e-site-${TS}`));
// Re-enter so the sidebar picker refreshes its roster, then switch sites.
await page.goto(`${BASE}/`);
await page.waitForTimeout(1500);
const sitePicker = (await page.$$('aside select'))[1];
if (sitePicker) {
  const target = await sitePicker.$$eval(
    'option',
    (els, want) => els.map((e) => ({ v: e.value, t: e.textContent ?? '' })).find((o) => (o.t ?? '').includes(want))?.v,
    `e2e-site-${TS}`,
  );
  if (target) {
    await Promise.all([page.waitForNavigation({ timeout: 15000 }).catch(() => null), sitePicker.selectOption(target)]);
    await page.waitForTimeout(1500);
    check('W11 switch persists new site', (await page.evaluate(() => localStorage.getItem('sentinel-site'))) === target);
    await page.goto(`${BASE}/cameras`);
    await page.waitForTimeout(1500);
    check('W11 new site shows none of the default cameras', !(await page.textContent('main')).includes(`e2e-cam-${TS}`));
    // Switch back so later runs and the operator find the default context.
    await page.goto(`${BASE}/`);
    await page.waitForTimeout(1500);
    const back = (await page.$$('aside select'))[1];
    if (back) {
      await Promise.all([page.waitForNavigation({ timeout: 15000 }).catch(() => null), back.selectOption(E2E_SITE)]);
      await page.waitForTimeout(1500);
    }
    check('W11 switched back to default site', (await page.evaluate(() => localStorage.getItem('sentinel-site'))) === E2E_SITE);
  } else {
    check('W11 switch persists new site', false, 'new site missing from picker');
  }
} else {
  check('W11 switch persists new site', false, 'no site picker (single site?)');
}

// ── W12. Hermetic cleanup: remove what this run created ────
if (cam?.id) {
  const del = await api(token, 'DELETE', `/cameras/${cam.id}`);
  check('W12 run camera removed', del.status === 200, `status ${del.status}`);
} else {
  check('W12 run camera removed', false, 'no camera from W1');
}
{
  const roster = (await api(token, 'GET', '/sites')).json ?? [];
  const mine = (Array.isArray(roster) ? roster : []).find((s) => s.name === `e2e-site-${TS}`);
  if (mine) {
    const delS = await api(token, 'DELETE', `/sites/${mine.id}`);
    check('W12 run site removed', delS.status === 200, `status ${delS.status}`);
  } else {
    check('W12 run site removed', false, 'site missing');
  }
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
