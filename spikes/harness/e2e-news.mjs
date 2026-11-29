// Loading bar, busy button, new-version banner and the news page, against a fresh
// local server (node server.mjs 8793 --app, empty .app-*.json).
// Usage: node e2e-news.mjs [base] [shotDir]
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const base = process.argv[2] || 'http://localhost:8793';
const shots = process.argv[3] || path.join(process.env.TMPDIR || '/tmp', 'ekonomi-news');
fs.mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

// A slow network: every API call waits 1.5 s
let version = null;
await page.route('**/exec', async (r) => { await new Promise((ok) => setTimeout(ok, 1500)); await r.continue(); });
await page.route('**/version.json*', (r) => (version ? r.fulfill({ contentType: 'application/json', body: JSON.stringify({ version }) }) : r.fulfill({ status: 404, body: '' })));

await page.goto(`${base}/#token=test-token-a`);
await page.waitForSelector('#progress:not([hidden])');
await page.fill('#myName', 'Alex');
await page.fill('#mySwish', '0701112233');
await page.click('form button');
await page.waitForSelector('.intro-dots');
await page.click('#introNext');
await page.fill('#introPct', '30');
await page.click('#introNext');
// while the percentage saves: loading bar and a busy button
await page.waitForSelector('#progress:not([hidden])');
assert.match(await page.textContent('#introNext'), /Sparar…/);
await page.screenshot({ path: path.join(shots, 'sparar.png') });
await page.waitForFunction(() => document.querySelector('#view h2')?.textContent === 'Din inkomst');
await page.waitForSelector('#progress', { state: 'hidden' });
await page.click('#introSkip');
await page.click('#introNext');
await page.waitForSelector('#tabs:not([hidden])');

// No banner while the published version matches (here: no version.json at all)
assert.equal(await page.isHidden('#update'), true);

// A new version is published: the banner appears when the app is shown again
version = 'abc12345';
await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
await page.waitForSelector('#update:not([hidden])');
assert.match(await page.textContent('#update'), /ny version/);
await page.screenshot({ path: path.join(shots, 'ny-version.png') });

// News page from settings
await page.click('#profile');
await page.click('a.news-link');
await page.waitForSelector('.card.news');
const firstTitle = await page.textContent('.card.news h2');
assert.ok(firstTitle.length > 5);
assert.match(await page.textContent('#title'), /Nyheter/);
await page.screenshot({ path: path.join(shots, 'nyheter.png'), fullPage: true });

// Reload clears the banner (version.json now matches nothing baked in locally, so it comes back after a check)
await page.click('#reloadApp');
await page.waitForSelector('#tabs:not([hidden])');

await browser.close();
assert.deepEqual(errors, []);
console.log('ALL OK');
