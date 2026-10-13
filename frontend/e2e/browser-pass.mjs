import { chromium } from 'playwright-core';
import fs from 'fs';

const BASE = process.env.E2E_BASE ?? 'http://127.0.0.1:13001';
const SHOTS = `${process.env.E2E_SHOTS ?? '/tmp/sentinel-shots'}/`;
const E2E_USER = process.env.E2E_USER ?? 'admin';
const E2E_PASS = process.env.E2E_PASS ?? '';
const E2E_SITE = process.env.E2E_SITE ?? '00000000-0000-0000-0000-000000000001';
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

const browser = await chromium.launch();
const page = await browser.newPage();

// 1. Login via UI
await page.goto(`${BASE}/login`);
await page.evaluate((site) => localStorage.setItem('sentinel-site', site), E2E_SITE);
await page.fill('input[placeholder="Username"]', E2E_USER);
await page.fill('input[type="password"]', E2E_PASS);
await page.click('button[type="submit"]');
await page.waitForFunction(() => document.body.innerText.includes('Logged in.'), null, { timeout: 10000 }).catch(() => null);
check('login submits and reports logged-in', (await page.content()).includes('Logged in.'));

// 2. Dashboard nav has new links
await page.goto(`${BASE}/`);
const nav = await page.textContent('nav');
for (const link of ['Analytics', 'Users', 'Audit', 'Two-factor']) {
  check(`nav contains ${link}`, nav.includes(link));
}

// 3. New pages render with content
const pages = [
  ['/analytics', 'Analytics (14 days)'],
  ['/users', 'Users & memberships'],
  ['/mfa', 'Two-factor authentication'],
  ['/audit', 'Audit log'],
];
for (const [path, heading] of pages) {
  await page.goto(`${BASE}${path}`);
  await page.waitForTimeout(1500);
  const body = await page.textContent('main');
  check(`${path} renders "${heading}"`, body.includes(heading), body.slice(0, 80));
  await page.screenshot({ path: `${SHOTS}${path.replaceAll('/', '-')}.png` });
}

// 4. Users roster loads (proves site header flows through api())
await page.goto(`${BASE}/users`);
await page.waitForTimeout(1500);
check('users roster shows admin', (await page.textContent('main')).includes('admin'));

// 5. Audit verify button
await page.goto(`${BASE}/audit`);
await page.click('button:has-text("Verify chain")');
await page.waitForFunction(() => document.body.innerText.includes('Chain intact'), null, { timeout: 10000 }).catch(() => null);
check('audit chain verifies in UI', (await page.textContent('main')).includes('Chain intact'));

// 6. Channel invalid-JSON guard
await page.goto(`${BASE}/channels`);
await page.waitForTimeout(1500);
const saveButtons = await page.$$('button:has-text("Save")');
if (saveButtons.length > 0) {
  const inputs = await page.$$('input[placeholder^="config JSON"]');
  if (inputs.length > 0) {
    await inputs[0].fill('{bad json');
    await saveButtons[0].click();
    await page.waitForTimeout(500);
    check('channel invalid JSON rejected client-side', (await page.textContent('main')).includes('invalid JSON'));
  }
}

// 7. Locale switch to ES on analytics
await page.goto(`${BASE}/analytics`);
await page.selectOption('label select', 'es').catch(() => null);
await page.waitForTimeout(800);
const esBody = await page.textContent('main');
check('locale switch renders Spanish', esBody.includes('Analíticas') || esBody.includes('Sin eventos'), esBody.slice(0, 80));
await page.screenshot({ path: `${SHOTS}/analytics-es.png` });

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
