// End-to-end: real Chrome subscribes via FCM, the Apps Script code (in the Node shim)
// signs VAPID and pushes, the service worker fetches the inbox and shows a notification.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const base = process.argv[2] || 'http://localhost:8791';
const headless = !process.argv.includes('--headed');
const profile = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'push-e2e-'));
const ctx = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless });
await ctx.grantPermissions(['notifications'], { origin: base });
const page = await ctx.newPage();
page.on('console', (m) => console.log('[page]', m.text()));
await page.goto(base);
await page.fill('#token', 'test-token-a');
await page.click('#save');
await page.click('#enablePush');
await page.waitForFunction(() => /Prenumererar|Fel/.test(document.getElementById('pushLog').textContent), null, { timeout: 30000 });
console.log('after subscribe:', await page.textContent('#pushLog'));

await page.click('#testPush');
try {
  await page.waitForFunction(() => /Push mottagen/.test(document.getElementById('pushLog').textContent), null, { timeout: 30000 });
} catch {
  console.log('no push within 30 s');
}
console.log('log:\n' + (await page.$$eval('#pushLog div', (ds) => ds.map((d) => d.textContent).join('\n'))));
const notes = await page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => `${n.title}: ${n.body}`));
console.log('notifications shown by SW:', notes);
await ctx.close();
