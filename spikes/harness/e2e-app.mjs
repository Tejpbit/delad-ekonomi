// Clicks through the app as both people against the local server (node server.mjs 8793 --app,
// started with empty .app-*.json) and saves a screenshot of each screen.
// Usage: node e2e-app.mjs [base] [shotDir]
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const base = process.argv[2] || 'http://localhost:8793';
const shots = process.argv[3] || path.join(process.env.TMPDIR || '/tmp', 'ekonomi-shots');
fs.mkdirSync(shots, { recursive: true });
const thisMonth = new Date().toISOString().slice(0, 7);
const addMonths = (m, k) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + k, 1)).toISOString().slice(0, 7);
const prev = addMonths(thisMonth, -1);
const prev2 = addMonths(thisMonth, -2);
const next = addMonths(thisMonth, 1);

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];
async function person(token, name) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/^Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on('response', (r) => { if (r.status() >= 400 && !/favicon\.ico$/.test(r.url())) errors.push(`${r.status()} ${r.url()}`); });
  await page.goto(`${base}/#token=${token}`);
  await page.waitForSelector('#myName');
  await shot(page, 'valkommen-' + name);
  await page.fill('#myName', name);
  await page.fill('#mySwish', '12345');
  await page.click('form button');
  assert.match(await page.textContent('#welcomeError'), /svenskt mobilnummer/);
  await page.fill('#mySwish', name === 'Alex' ? '+46 70-111 22 33' : '070 444 55 66');
  await page.click('form button');
  // the first-open steps are tested in e2e-intro.mjs; skip through them here
  await page.waitForSelector('.intro-dots');
  await page.click('#introNext');
  await page.click('#introSkip');
  await page.click('#introSkip');
  await page.click('#introNext');
  await page.waitForSelector('#tabs:not([hidden])');
  return page;
}
let n = 0;
async function shot(page, name) {
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(shots, `${String(++n).padStart(2, '0')}-${name}.png`), fullPage: true });
}
async function toastSays(page, re) {
  await page.waitForFunction((src) => new RegExp(src).test(document.getElementById('toast').textContent) && !document.getElementById('toast').hidden, re.source);
}
const text = (page, sel) => page.textContent(sel);

const a = await person('test-token-a', 'Alex');
await shot(a, 'oversikt-tom');

// Settings: percentage, names, swish numbers
await a.click('a[data-tab="installningar"]');
await a.click('#newPct');
await a.fill('dialog input[name="pct"]', '30');
await a.fill('dialog input[name="month"]', prev2);
await a.click('dialog button:not([type])');
await toastSays(a, /Procentsats sparad/);
assert.equal(await a.inputValue('input[data-set="swish:p1"]'), '0701112233');
await a.fill('input[data-set="swish:p1"]', '0701112233');
await a.dispatchEvent('input[data-set="swish:p1"]', 'change');
await toastSays(a, /Sparat/);
await a.fill('input[data-set="swish:p2"]', '0704445566');
await a.dispatchEvent('input[data-set="swish:p2"]', 'change');
await toastSays(a, /Sparat/);
await shot(a, 'installningar');
assert.match(await text(a, '#view'), /30 %/);

// Incomes for Alex
async function income(page, person, month, { forecast, amount }) {
  await page.click('a[data-tab="inkomster"]');
  await page.click(`.cell[data-p="${person}"][data-m="${month}"]`);
  if (forecast !== undefined) await page.fill('dialog input[name="forecast"]', forecast);
  if (amount !== undefined) await page.fill('dialog input[name="amount"]', amount);
  await page.click('dialog button:not([type])');
  await toastSays(page, /Inkomst bekräftad|Prognos sparad/);
}
await income(a, 'p1', prev2, { amount: '40 000' });
await income(a, 'p1', prev, { amount: '0' });
await income(a, 'p1', thisMonth, { forecast: '35000' });
await income(a, 'p1', next, { forecast: '35000' });

// Kim
const b = await person('test-token-b', 'Kim');
await b.click('a[data-tab="installningar"]');
assert.equal(await b.inputValue('input[data-set="swish:p2"]'), '0704445566');
await income(b, 'p2', prev2, { amount: '0' });
await income(b, 'p2', prev, { amount: '25000' });
await b.click('a[data-tab="inkomster"]');
await b.click(`.cell[data-p="p2"][data-m="${thisMonth}"]`);
await b.fill('dialog input[name="forecast"]', '20000');
assert.match(await text(b, '#topot'), /30 % till potten: 6 000 kr/);
await shot(b, 'inkomst-dialog');
await b.click('dialog button:not([type])');
await toastSays(b, /Prognos sparad/);
await shot(b, 'inkomster');

// Alex: manual expense
await a.click('a[data-tab="ny"]');
await a.click('[data-mode="manual"]');
await a.fill('input[name="amount"]', '1 200,50');
await a.fill('input[name="store"]', 'ICA Kvantum');
// a double tap must save only once (the totals below would be off otherwise)
await a.$eval('#addBody form button', (b) => { b.click(); b.click(); });
await toastSays(a, /Utlägg 1 200,50 kr sparat/);

// Kim: scan a receipt (fake Gemini), leave the candle out as private
await b.click('a[data-tab="ny"]');
await b.click('[data-mode="scan"]');
const jpeg = await b.evaluate(() => {
  const c = document.createElement('canvas');
  c.width = 400; c.height = 600;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, 400, 600); g.fillStyle = '#000'; g.font = '20px monospace'; g.fillText('JYSK', 20, 40);
  return c.toDataURL('image/jpeg').split(',')[1];
}).then((s) => Buffer.from(s, 'base64'));
const today = new Date().toISOString().slice(0, 10);
await b.route('**/exec', async (r) => {
  const res = await r.fetch();
  const body = await res.json();
  if (body.receipt?.lines) body.receipt.date = '2020-12-20';
  await r.fulfill({ response: res, json: body });
});
await b.setInputFiles('#pick', { name: 'kvitto.jpg', mimeType: 'image/jpeg', buffer: jpeg });
await b.waitForSelector('#dateDoubt');
assert.equal(await b.inputValue('#sDate'), today);
await shot(b, 'kvitto-fel-ar');
await b.fill('#sDate', '2026-11-28');
assert.equal(await b.locator('#dateDoubt').count(), 0);
await b.unroute('**/exec');
assert.match(await text(b, '.check'), /Summerar till kvittots 1 148,90 kr/);
await b.click('[data-photo2]');
await b.waitForSelector('dialog img[data-zoom]');
await shot(b, 'jamfor-kvitto');
await b.click('dialog [data-close]');
// add and remove an item, the total stays the same
await b.click('[data-add-item]');
await b.fill('dialog input[name="name"]', 'Påse');
await b.fill('dialog input[name="price"]', '3');
await b.click('dialog button:not([type])');
assert.match(await text(b, '[data-editor]'), /Påse/);
assert.match(await text(b, '.check'), /Varorna blir 1 151,90 kr/);
await b.click('.item:has-text("Påse") [data-edit]');
await b.click('dialog [data-remove]');
assert.doesNotMatch(await text(b, '[data-editor]'), /Påse/);
await b.click('.item:has-text("Doftljus") input[type=checkbox]');
assert.match(await text(b, '.save-bar'), /1 099 kr/);
await shot(b, 'kvitto');
await b.click('#saveScan');
await toastSays(b, /Utlägg 1 099 kr sparat/);

// Overview for both
await a.click('#refresh');
await a.waitForTimeout(300);
await a.click('a[data-tab=""]');
await shot(a, 'oversikt-alex');
await b.click('a[data-tab=""]');
await shot(b, 'oversikt-kim');

// Owed: Alex 12 000, Kim 7 500; spent 2 299,50; Alex's share = 2299.50*12000/19500 = 1415.08
const view = await text(a, '#view');
assert.match(view, /Kvar i potten[\s\S]*?17 200,50 kr/);
assert.match(await text(a, '[data-part="potHeld"]'), /Har på kontot\s*Alex\s*10 799,50 kr/);
assert.match(await text(a, '[data-part="potShare"]'), /Äger av potten\s*Alex\s*10 584,92 kr/);
assert.equal(await a.locator('#view .card.hero').count(), 0);
assert.match(await a.textContent('#view > .card:first-child'), /Kvar i potten/);
assert.match(view, /ligger 214,58 kr efter\. Swish föreslås från 500 kr/);

// Below the default 500 kr threshold: no swish card yet. Lower the threshold to 100 kr.
await a.click('a[data-tab="installningar"]');
await a.fill('input[data-set="tröskel"]', '100');
await a.dispatchEvent('input[data-set="tröskel"]', 'change');
await toastSays(a, /Sparat/);
// Alex put most into the pot, so his share of the purchases is larger: he owes Kim.
await a.click('a[data-tab=""]');
await a.waitForSelector('.card.hero');
const aView = await text(a, '#view');
assert.match(aView, /Du ska swisha Kim\s*214,58 kr/);
const swishHref = await a.getAttribute('.card.hero a.btn', 'href');
assert.match(decodeURIComponent(swishHref), /"payee":\{"value":"0704445566"\}.*"amount":\{"value":214\.58\}/);
await shot(a, 'swisha');
await b.click('#refresh');
await b.waitForSelector('.card.hero');
assert.match(await text(b, '#view'), /Alex ska swisha dig\s*214,58 kr/);
await shot(b, 'fa-swish');
await a.click('#paid');
await a.click('dialog [data-yes]');
await toastSays(a, /Swish registrerad/);
assert.equal(await a.locator('#view .card.hero').count(), 0);
assert.doesNotMatch(await text(a, '#view'), /ligger .* efter/);
await shot(a, 'jamnt');

// History: edit and delete
await a.click('#refresh');
await a.waitForTimeout(300);
await a.click('a[data-tab="historik"]');
await a.click('.entry:has-text("ICA Kvantum")');
await a.click('dialog [data-edit]');
await a.fill('dialog input[name="amount"]', '1300');
await a.click('dialog button:not([type])');
await toastSays(a, /sparad/);
await a.click('.entry:has-text("ICA Kvantum")');
await shot(a, 'post');
await a.click('dialog [data-del]');
await a.click('dialog [data-yes]');
await toastSays(a, /borttagen/);
assert.equal(await a.locator('.entry.deleted').count(), 1);
await shot(a, 'historik');

// Money back from a cancelled booking: Alex got it, so it shows in history and Alex now owes Kim
await a.click('a[data-tab="ny"]');
await a.click('[data-mode="refund"]');
await a.fill('input[name="amount"]', '800');
await a.fill('input[name="store"]', 'Hotellet');
await a.click('#addBody form button');
await toastSays(a, /800 kr tillbaka sparat/);
await a.waitForSelector('#view .card.hero');
assert.match(await text(a, '#view'), /Använt\s*299 kr/);
assert.match(await text(a, '#view'), /Du ska swisha Kim/);
await shot(a, 'pengar-tillbaka');

// Scrub the pot back: one step back is the state after the latest entry, two is before it
const setPot = (i) => a.$eval('#potRange', (r, k) => { r.value = Number(r.max) + k; r.dispatchEvent(new Event('input')); }, i);
await setPot(-1);
assert.match(await text(a, '#potNow'), /I potten/);
const heldThen = await text(a, '[data-part="potHeld"]');
await shot(a, 'potten-bakat');
await a.click('#potBack');
assert.notEqual(await text(a, '[data-part="potHeld"]'), heldThen);
await a.click('#potForward');
assert.equal(await text(a, '[data-part="potHeld"]'), heldThen);
await a.click('[data-step]');
assert.match(await text(a, 'dialog'), /Så påverkades potten/);
await a.click('dialog [data-close]');
await a.$eval('#potRange', (r) => { r.value = 0; r.dispatchEvent(new Event('input')); });
assert.match(await text(a, '#potNow'), /Innan ni började\s*Tillbaka till nu\s*0 kr/);
await a.click('#potToNow');
assert.match(await text(a, '#potNow'), /Kvar i potten/);
await a.click('a[data-tab="historik"]');
assert.match(await text(a, '.entry:has-text("Hotellet")'), /Tillbaka från Hotellet.*\+800 kr/s);
await a.click('.entry:has-text("Hotellet")');
assert.match(await text(a, '.effect'), /Kvar i potten.*\+800[\s\S]*Har på kontot\s*Alex[\d\s,−]*\+800\s*Kim/);
await shot(a, 'post-effekt');
await a.click('dialog [data-close]');

// Fixed monthly income: this month is confirmed once its payday (25th) has passed, later months show as fixed forecast
const paidThisMonth = new Date().getDate() >= 25;
await a.click('a[data-tab="inkomster"]');
await a.click('#newFixed');
await a.fill('dialog input[name="amount"]', '30 000');
await a.fill('dialog input[name="month"]', thisMonth);
await a.click('dialog button:not([type])');
await toastSays(a, /Fast inkomst sparad/);
assert.match(await text(a, `.cell[data-p="p1"][data-m="${thisMonth}"]`), paidThisMonth ? /fast ✓\s*30 000 kr/ : /prognos\s*35 000 kr/);
assert.match(await text(a, `.cell[data-p="p1"][data-m="${addMonths(thisMonth, 2)}"]`), /fast\s*30 000 kr/);
await a.click(`.cell[data-p="p1"][data-m="${thisMonth}"]`);
assert.match(await text(a, 'dialog'), paidThisMonth ? /Fast inkomst 30 000 kr gäller den här månaden och räknas som bekräftad\./ : /och räknas som bekräftad efter löningsdagen/);
await shot(a, 'fast-inkomst-dialog');
await a.click('dialog [data-close]');
await shot(a, 'fast-inkomst');

// A saved receipt: show the photo, then the other person edits its items
await a.click('a[data-tab="historik"]');
await a.click('.entry:has-text("JYSK")');
await a.click('dialog [data-photo]');
await a.waitForSelector('dialog img[data-zoom]');
await a.click('dialog:has(img[data-zoom]) [data-close]');
await a.click('dialog [data-items]');
await a.waitForSelector('dialog [data-editor] .item');
await a.click('dialog .item:has-text("Doftljus") input[type=checkbox]');
assert.match(await text(a, 'dialog [data-shared]'), /1 148,90 kr/);
await shot(a, 'andra-varor');
await a.click('dialog [data-save]');
await toastSays(a, /sparad/);
assert.match(await text(a, '.entry:has-text("JYSK")'), /1 148,90 kr/);

// The pot pays 10 % of one item, the rest is the payer's own
await a.click('.entry:has-text("JYSK")');
await a.click('dialog [data-items]');
await a.click('dialog .item:has-text("Doftljus") [data-edit]');
const itemPrice = Number((await a.inputValue('dialog input[name="price"]')).replace(',', '.'));
const tenth = Math.round(itemPrice * 10) / 100;
const sv = (v) => v.toLocaleString('sv-SE', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2 }).replace(/\s/g, ' ');
await a.fill('dialog input[name="percent"]', '150');
await a.click('dialog form .actions button:not([type])');
await toastSays(a, /mellan 0 och 100/);
await a.click('dialog [data-percent="10"]');
assert.ok((await text(a, 'dialog [data-part-sum]')).replace(/\s/g, ' ').includes(`Potten betalar ${sv(tenth)} kr`));
await shot(a, 'del-av-vara');
await a.click('dialog form .actions button:not([type])');
assert.match(await text(a, 'dialog .item:has-text("Doftljus")'), /10 % från potten/);
const partial = (await text(a, 'dialog [data-shared]')).replace(/\s/g, ' ');
assert.equal(partial, `${sv(Math.round((1148.9 - itemPrice + tenth) * 100) / 100)} kr`);
await shot(a, 'del-av-vara-lista');
await a.click('dialog [data-save]');
await toastSays(a, /sparad/);
assert.ok((await text(a, '.entry:has-text("JYSK")')).replace(/\s/g, ' ').includes(partial));
await a.click('.entry:has-text("JYSK")');
assert.match(await text(a, 'dialog .item:has-text("Doftljus")'), /10 % från potten/);
await a.click('dialog [data-close]');
await a.click('#tabs a[data-tab=""]');
assert.match(await text(a, '.even-out'), /Ska (swisha|få)/);
await shot(a, 'jamna-ut');

// New login link for me: still logged in here; the admin makes a new one for Kim, who is logged out
await a.click('#profile');
await a.click('#rotateMe');
await a.click('dialog [data-yes]');
await a.waitForSelector('dialog textarea');
const myLink = await a.inputValue('dialog textarea');
assert.match(myLink, /#token=[A-Za-z0-9]{22}$/);
await shot(a, 'ny-lank');
await a.click('dialog [data-close]');
await a.click('#refresh');
await a.waitForTimeout(500);
assert.equal(await a.isVisible('#tabs'), true);
await a.click('#rotateOther');
await a.click('dialog [data-yes]');
await a.waitForSelector('dialog textarea');
const kimLink = await a.inputValue('dialog textarea');
await a.click('dialog [data-close]');
await b.click('#refresh');
await b.waitForSelector('#tok');
await b.fill('#tok', kimLink);
await b.click('#go');
await b.waitForSelector('#tabs:not([hidden])');

// Notifications went to the other person for each change (recorded by the server)
const pushes = await (await fetch(`${base}/_pushes`)).json();
console.log(`pushes recorded: ${pushes.length}`);

// Dev menu still opens the test page
await a.click('a[data-tab="installningar"]');
await a.click('a[href^="dev/"]');
await a.waitForSelector('text=Ekonomi – testsida');
await shot(a, 'dev');

await browser.close();
assert.deepEqual(errors, []);
console.log(`ALL OK, ${n} screenshots in ${shots}`);
