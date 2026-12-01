// Walks both people through the first-open steps against a fresh local server
// (node server.mjs 8793 --app, empty .app-*.json).
// Usage: node e2e-intro.mjs [base] [shotDir]
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const base = process.argv[2] || 'http://localhost:8793';
const shots = process.argv[3] || path.join(process.env.TMPDIR || '/tmp', 'ekonomi-intro');
fs.mkdirSync(shots, { recursive: true });
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; A142) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];
let n = 0;
const shot = async (page, name) => { await page.waitForTimeout(150); await page.screenshot({ path: path.join(shots, `${String(++n).padStart(2, '0')}-${name}.png`), fullPage: true }); };
const heading = (page) => page.textContent('#view h2');

async function open(token, name, phone) {
  const ctx = await browser.newContext({ userAgent: ANDROID, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/#token=${token}`);
  await page.fill('#myName', name);
  await page.fill('#mySwish', phone);
  await page.click('form button');
  await page.waitForSelector('.intro-dots');
  return page;
}

// Alex starts: sets the percentage and a fixed salary
const a = await open('test-token-a', 'Alex', '0701112233');
assert.equal(await heading(a), 'Så funkar det');
await shot(a, 'sa-funkar-det');
await a.click('#introNext');
assert.equal(await heading(a), 'Hur många procent?');
await a.click('#introNext');
await a.waitForSelector('#toast:not([hidden])');
assert.match(await a.textContent('#toast'), /procentsats/);
await a.fill('#introPct', '25');
await shot(a, 'procent');
await a.click('#introNext');
await a.waitForFunction(() => document.querySelector('#view h2')?.textContent === 'Din inkomst');
await shot(a, 'inkomst');
await a.fill('#introIncome', '30 000');
await a.click('#introNext');
await a.waitForFunction(() => document.querySelector('#view h2')?.textContent === 'Notiser');
assert.match(await a.textContent('#view'), /Installera app/);
await shot(a, 'notiser');
await a.click('#introNext');
await a.waitForSelector('#tabs:not([hidden])');
assert.match(await a.textContent('#view'), /Kvar i potten/);
assert.doesNotMatch(await a.textContent('#view'), /Ingen procentsats är satt/);

// Back button works and a reload does not show the steps again
await a.reload();
await a.waitForSelector('#tabs:not([hidden])');

// Kim: sees Alex's percentage, has an uneven income
const b = await open('test-token-b', 'Kim', '0704445566');
await b.click('#introNext');
assert.match(await b.textContent('#view'), /Alex har satt 25 %/);
await shot(b, 'procent-satt');
await b.click('#introNext');
await b.click('[data-kind="ojamn"]');
assert.match(await b.textContent('#introIncomeLabel'), /Ungefär hur mycket får du i/);
await b.click('#introBack');
assert.equal(await heading(b), 'Hur många procent?');
await b.click('#introNext');
await b.click('[data-kind="ojamn"]');
await b.fill('#introIncome', '20000');
await b.click('#introNext');
await b.waitForFunction(() => document.querySelector('#view h2')?.textContent === 'Notiser');
await b.click('#introNext');
await b.waitForSelector('#tabs:not([hidden])');
await b.click('a[data-tab="inkomster"]');
const thisMonth = new Date().toISOString().slice(0, 7);
assert.match(await b.textContent(`.cell[data-p="p2"][data-m="${thisMonth}"]`), /prognos\s*20 000 kr/);
// fixed income counts as confirmed once this month's payday (25th) has passed
assert.match(await b.textContent(`.cell[data-p="p1"][data-m="${thisMonth}"]`), new Date().getDate() >= 25 ? /fast ✓\s*30 000 kr/ : /fast\s*30 000 kr/);
await shot(b, 'efter-intro');

await browser.close();
assert.deepEqual(errors, []);
console.log(`ALL OK, ${n} screenshots in ${shots}`);
