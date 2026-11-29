// Runs every photo in receipts/ through the deployed Apps Script + Gemini and the page's
// line aggregation, and compares with receipts/expected.json (both kept out of git).
// Usage: node test-photos.mjs [--lines]
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';

const root = path.join(import.meta.dirname, '..', '..');
const dir = path.join(import.meta.dirname, 'receipts');
const api = fs.readFileSync(path.join(root, 'spikes/pwa/config.js'), 'utf8').match(/'(.*)'/)[1];
const tokens = JSON.parse(fs.readFileSync(path.join(root, '.secrets/tokens.json'), 'utf8'));
const token = Object.keys(tokens).find((k) => tokens[k] === 'Alex');
const expected = fs.existsSync(path.join(dir, 'expected.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'expected.json'), 'utf8')) : {};
const showLines = process.argv.includes('--lines');

const appSrc = fs.readFileSync(path.join(root, 'spikes/pwa/app.js'), 'utf8');
const ctx = vm.createContext({});
vm.runInContext(appSrc.slice(appSrc.indexOf('const ore ='), appSrc.indexOf('function renderItems(')) + '\nthis.itemsFromLines = itemsFromLines;', ctx);

// Same size and quality as the page sends (downscale to 1600 px, JPEG).
function asPageSends(file) {
  const out = path.join(process.env.TMPDIR || '/tmp', 'receipt-scaled.jpg');
  execFileSync('sips', ['-Z', '1600', '-s', 'format', 'jpeg', '-s', 'formatOptions', '85', file, '--out', out], { stdio: 'ignore' });
  return fs.readFileSync(out).toString('base64');
}

let failures = 0;
for (const f of fs.readdirSync(dir).filter((f) => /\.(jpe?g|png)$/i.test(f)).sort()) {
  const res = await fetch(api, { method: 'POST', body: JSON.stringify({ action: 'scanReceipt', token, image: asPageSends(path.join(dir, f)), mime: 'image/jpeg' }) }).then((r) => r.json());
  const exp = expected[f];
  if (!res.ok) { failures++; console.log(`✗ ${f}: ${res.error.slice(0, 200)}`); continue; }
  const { items, total } = ctx.itemsFromLines(res.receipt.lines);
  const sum = items.reduce((s, i) => s + i.price, 0);
  const ok = exp ? total === Math.round(exp.total * 100) && sum === total : sum === total;
  if (!ok) failures++;
  console.log(`${ok ? '✓' : '✗'} ${exp?.store ?? f} (${res.model}, ${res.ms} ms): items ${(sum / 100).toFixed(2)} / total ${total === null ? '?' : (total / 100).toFixed(2)}${exp ? ' / expected ' + exp.total.toFixed(2) : ''}`);
  for (const it of items) console.log(`    ${(it.price / 100).toFixed(2).padStart(9)}  ${it.name}${it.discount ? ` (rabatt ${(it.discount / 100).toFixed(2)})` : ''}${it.pant ? ` (pant ${(it.pant / 100).toFixed(2)})` : ''}${it.uncertain ? ' ⚠' : ''}`);
  if (showLines || !ok) for (const l of res.receipt.lines) console.log(`      ${l.type.padEnd(12)} ${String(l.amount ?? '').padStart(9)}  ${l.text}`);
}
console.log(failures ? `${failures} FAILED` : 'ALL OK');
process.exit(failures ? 1 : 0);
