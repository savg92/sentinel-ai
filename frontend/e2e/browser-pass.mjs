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
// retry. Anything else failing twice is a real failure.
async function uiLogin() {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await page.goto(`${BASE}/login`);
    await page.evaluate((site) => localStorage.setItem('sentinel-site', site), E2E_SITE);
    await page.fill('input[placeholder="Username"]', E2E_USER);
    await page.fill('input[type="password"]', E2E_PASS);
    await page.click('button[type="submit"]');
    await page.waitForURL(`${BASE}/`, { timeout: 15000 }).catch(() => null);
    if (new URL(page.url()).pathname === '/') return true;
    const msg = await page.textContent('main').catch(() => '');
    if (!msg.includes('429')) return false;
    await page.waitForTimeout(65000);
  }
  return new URL(page.url()).pathname === '/';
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
await page.fill('input[placeholder="Name"]', `e2e-cam-${TS}`);
await page.fill('input[placeholder^="rtsp"]', 'rtsp://e2e/stream');
await page.click('button[type="submit"]');
await page.waitForFunction((t) => document.body.innerText.includes(t), `e2e-cam-${TS}`, { timeout: 10000 }).catch(() => null);
check('W1 camera created in UI', (await page.textContent('main')).includes(`e2e-cam-${TS}`));
const cams = (await api(token, 'GET', '/cameras')).json ?? [];
const cam = cams.find((c) => c.name === `e2e-cam-${TS}`);
check('W1 camera visible via API', !!cam);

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
// Proof of clean state: a plain password login afterwards must yield an
// access token directly (no mfaRequired). Anything less fails loudly so a
// dirty MFA state can never poison later runs silently again.
let mfaOk = false;
try {
  await page.goto(`${BASE}/mfa`);
  await page.click('button:has-text("Start setup")');
  await page.waitForFunction(() => document.body.innerText.includes('Secret'), null, { timeout: 10000 });
  const secret = await page.textContent('code');
  const code = totp(secret.trim().split(/\s+/)[0]);
  await page.fill('input[placeholder^="6-digit"]', code);
  await page.click('button:has-text("Enable")');
  await page.waitForTimeout(1000);
  const code2 = totp(secret.trim().split(/\s+/)[0]);
  await page.fill('input[placeholder^="6-digit"]', code2);
  await page.click('button:has-text("Disable")');
  await page.waitForTimeout(1000);
  const relogin = await apiLogin();
  mfaOk = !!relogin?.accessToken && !relogin?.mfaRequired;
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
await page.evaluate((site) => localStorage.setItem('sentinel-site', site), E2E_SITE);
await page.fill('input[placeholder="Username"]', E2E_USER);
await page.fill('input[type="password"]', E2E_PASS);
await page.click('button[type="submit"]');
await page.waitForURL(`${BASE}/`, { timeout: 10000 }).catch(() => null);
await page.evaluate(() => localStorage.setItem('sentinel-token', 'garbage-token'));
// Drop the refresh cookie too: otherwise the backend silently refreshes and
// there is no expiry to handle. True expired session = both tokens dead.
await page.context().clearCookies();
await page.goto(`${BASE}/events`);
await page.waitForURL(`${BASE}/login`, { timeout: 10000 }).catch(() => null);
check('W9 expired session redirects to login', new URL(page.url()).pathname === '/login');
check('W9 stale token cleared on expiry', (await page.evaluate(() => localStorage.getItem('sentinel-token'))) === null);
// Restore the session the expiry test wiped.
await page.fill('input[placeholder="Username"]', E2E_USER);
await page.fill('input[type="password"]', E2E_PASS);
await page.click('button[type="submit"]');
await page.waitForURL(`${BASE}/`, { timeout: 15000 }).catch(() => null);
if (new URL(page.url()).pathname !== '/') {
  // Throttled mid-run: wait out the window once, then retry a single login.
  const msg = await page.textContent('main').catch(() => '');
  if (msg.includes('429')) {
    await page.waitForTimeout(65000);
    await page.fill('input[placeholder="Username"]', E2E_USER);
    await page.fill('input[type="password"]', E2E_PASS);
    await page.click('button[type="submit"]');
    await page.waitForURL(`${BASE}/`, { timeout: 15000 }).catch(() => null);
  }
}
check('W9 re-login works after expiry logout', new URL(page.url()).pathname === '/');

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
