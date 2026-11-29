// Renders receipts in a few common Swedish layouts, sends them through the deployed
// Apps Script + Gemini, and checks that the page's line aggregation hits each total.
// Usage: node test-receipts.mjs   (needs ../../.secrets/tokens.json and Chrome)
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = path.join(import.meta.dirname, '..', '..');
const api = fs.readFileSync(path.join(root, 'spikes/pwa/config.js'), 'utf8').match(/'(.*)'/)[1];
const tokens = JSON.parse(fs.readFileSync(path.join(root, '.secrets/tokens.json'), 'utf8'));
const token = Object.keys(tokens).find((k) => tokens[k] === 'Alex');

const appSrc = fs.readFileSync(path.join(root, 'spikes/pwa/app.js'), 'utf8');
const fnSrc = appSrc.slice(appSrc.indexOf('const ore ='), appSrc.indexOf('function renderItems('));
const ctx = vm.createContext({});
vm.runInContext(fnSrc + '\nthis.itemsFromLines = itemsFromLines;', ctx);

const RECEIPTS = {
  'ica-rabatt-pant-tusental': {
    total: 1421.39,
    lines: ['ICA NÄRA SOLGLÄNTAN', 'Org.nr 556000-0000', '2026-11-28 17:42', '', 'MJÖLK 3% 1,5L              18,95', 'KRONFÅGEL KYCKLING', '2 st * 12,90               25,80', 'PASTA FUSILLI 500G         24,90', 'SNUS GENERAL               62,00', 'BANANER 0,812kg*26,90      21,84', 'Rabatt bananer             -5,00', 'COCA COLA 1,5L             21,90', '+Pant                       2,00', 'KAFFEBRYGGARE MOCCA   1 249,00', '', 'TOTALT                  1 421,39', 'Moms 12%                   22,18', 'Bankkort             1 421,39'],
  },
  'coop-belopp-pa-antalsrad': {
    total: 130.70,
    lines: ['Coop Konsum Centrum', 'Kvitto 4411   2026-11-27 12:03', '', 'Ägg 12-p frigående', '   1 st x 39,95           39,95', 'Smör Svenskt 500g', '   2 st x 34,90           69,80', 'Erbjudande 2 för 60       -9,80', 'Gurka', '   0,354 kg x 29,90       10,58', 'Ramlösa citrus 33cl', '   2 st x 8,95            17,90', 'Pant 2 x 1,00              2,00', 'Öresavrundning            +0,27', '', 'Att betala               130,70', 'Varav moms 12%            15,08'],
  },
  'willys-rabatt-utan-minus': {
    total: 205.50,
    lines: ['WILLYS Göteborg', '2026-11-26', '', 'Kaffe Gevalia 450g          64,90', '  Rabatt Willys Plus          15,00', 'Toalettpapper 8-p           59,90', 'Tvättmedel color 1,1kg      74,90', 'Banan                       20,80', '', 'SUMMA                      205,50', 'Kort                       205,50'],
  },
};

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
let failures = 0;
for (const [name, r] of Object.entries(RECEIPTS)) {
  const jpg = await page.evaluate((lines) => {
    const c = document.createElement('canvas');
    c.width = 820;
    c.height = 70 + lines.length * 42;
    const g = c.getContext('2d');
    g.fillStyle = '#f7f5ef';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#222';
    g.font = '26px Courier New';
    lines.forEach((l, i) => g.fillText(l, 30, 60 + i * 42));
    return c.toDataURL('image/jpeg', 0.85).split(',')[1];
  }, r.lines);
  const res = await fetch(api, { method: 'POST', body: JSON.stringify({ action: 'scanReceipt', token, image: jpg, mime: 'image/jpeg' }) }).then((x) => x.json());
  if (!res.ok) {
    console.log(`✗ ${name}: ${res.error.slice(0, 200)}`);
    failures++;
    continue;
  }
  const { items, total } = ctx.itemsFromLines(res.receipt.lines);
  const sum = items.reduce((s, i) => s + i.price, 0);
  const ok = total === Math.round(r.total * 100) && sum === total;
  if (!ok) failures++;
  console.log(`${ok ? '✓' : '✗'} ${name} (${res.model}, ${res.ms} ms): items ${(sum / 100).toFixed(2)} / total ${total === null ? '?' : (total / 100).toFixed(2)} / expected ${r.total.toFixed(2)}`);
  for (const it of items) console.log(`    ${(it.price / 100).toFixed(2).padStart(8)}  ${it.name}${it.discount ? ` (rabatt ${it.discount / 100})` : ''}${it.pant ? ` (pant ${it.pant / 100})` : ''}${it.uncertain ? ' ⚠' : ''}`);
  if (!ok) for (const [i, l] of res.receipt.lines.entries()) console.log(`      ${i} ${l.type} ${l.amount} ${l.text}`);
}
await browser.close();
console.log(failures ? `${failures} FAILED` : 'ALL OK');
process.exit(failures ? 1 : 0);
