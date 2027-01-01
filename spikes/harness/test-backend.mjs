// Runs the backend (.gs files) in the Node shim with an in-memory sheet and a stubbed
// push service, and checks the ledger math, the API, logging and notifications.
import assert from 'node:assert/strict';
import path from 'node:path';
import { createAppsScript, createFakeDrive } from './appsscript-shim.mjs';

let clock = new Date('2026-03-10T08:00:00Z');
const pushes = [];
const gas = createAppsScript({
  dir: path.join(import.meta.dirname, '..', '..', 'backend'),
  now: () => clock,
  fetchStub: (url) => {
    pushes.push(url);
    return { status: 201, body: '' };
  },
});
const { ctx, store, sheets, triggers } = gas;
store.TOKENS = JSON.stringify({ ta: 'p1', tb: 'p2' });
store.SUBSCRIPTIONS = JSON.stringify({
  'https://push.example/a': { user: 'p1', subscription: { endpoint: 'https://push.example/a' } },
  'https://push.example/b': { user: 'p2', subscription: { endpoint: 'https://push.example/b' } },
});

function call(token, body) {
  return JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ token, ...body }) } }).getContent());
}
const save = (token, entry) => call(token, { action: 'save', entry });
const inbox = (who) => JSON.parse(store.INBOX)[who].at(-1);
const queued = (who) => JSON.parse(store.INBOX)[who].map((m) => m.body).join('\n');
const pushedTo = (who) => pushes.filter((u) => u.endsWith(who === 'p1' ? '/a' : '/b')).length;
let step = 0;
const ok = (name) => console.log(`✓ ${++step} ${name}`);

// Empty state
let s = call('ta', { action: 'state' });
assert.equal(s.ok, true);
assert.equal(s.me, 'p1');
assert.deepEqual(s.people.map((p) => p.key), ['p1', 'p2']);
assert.equal(s.threshold, 50000);
assert.deepEqual(s.people.map((p) => [p.name, p.named]), [['Person 1', false], ['Person 2', false]]);
call('ta', { action: 'setSetting', key: 'namn:p1', value: 'Alex' });
s = call('tb', { action: 'setSetting', key: 'namn:p2', value: 'Kim' });
assert.deepEqual(s.people.map((p) => [p.name, p.named]), [['Alex', true], ['Kim', true]]);
assert.equal(s.people[0].intro, false);
assert.equal(call('ta', { action: 'setSetting', key: 'intro:p1', value: '1' }).people[0].intro, true);
assert.equal(s.summary.pot.in, 0);
assert.equal(s.summary.settlement, null);
ok('empty state; names registered in the app');

assert.equal(call('nope', { action: 'state' }).ok, false);
ok('bad token rejected');

// 30 % from January
s = save('ta', { type: 'procent', month: '2026-01', amount: 3000 });
assert.equal(s.ok, true, s.error);
assert.equal(s.saved, 1);
assert.equal(s.summary.percent, 30);
assert.equal(inbox('p2').body, 'procentsats 30 % från 2026-01 (#1)');
assert.equal(pushedTo('p2'), 1);
assert.equal(pushedTo('p1'), 0);
ok('percentage saved, other person notified');

// Incomes: one person earns in January, the other in February
save('ta', { type: 'inkomst', month: '2026-01', amount: 4000000 });
save('tb', { type: 'inkomst', month: '2026-01', amount: 0 });
save('ta', { type: 'inkomst', month: '2026-02', amount: 0 });
s = save('tb', { type: 'inkomst', month: '2026-02', amount: 2000000 });
assert.deepEqual(s.summary.persons.map((p) => p.owed), [1200000, 600000]);
assert.equal(s.summary.pot.in, 1800000);
ok('owed = 30 % of each confirmed income');

// Shared purchases paid with private cards
save('ta', { type: 'utlagg', date: '2026-01-15', amount: 300000, store: 'ICA' });
s = save('tb', { type: 'utlagg', date: '2026-02-03', amount: 600000, store: 'JYSK', items: [{ name: 'Täcke', price: 600000 }] });
const [a, b] = s.summary.persons;
assert.equal(s.summary.pot.spent, 900000);
assert.equal(s.summary.pot.left, 900000);
assert.deepEqual([a.share, b.share], [600000, 300000]);
assert.deepEqual([a.balance, b.balance], [-300000, 300000]);
assert.deepEqual([a.potShare, b.potShare], [600000, 300000]);
assert.deepEqual([a.potHeld, b.potHeld], [900000, 0]);
// the pot step by step, in date order: p1's purchase on 15 Jan comes before the incomes of 25 Jan and 25 Feb
assert.deepEqual(s.summary.timeline.map((t) => [t.date, t.amount, t.pot.left]), [
  ['2026-01-15', -300000, -300000], ['2026-01-25', 1200000, 900000], ['2026-02-03', -600000, 300000], ['2026-02-25', 600000, 900000]]);
assert.deepEqual(s.summary.settlement, { from: 'p1', to: 'p2', amount: 300000 });
ok('costs split by contribution; p1 owes p2 3 000 kr');

assert.equal(inbox('p1').title, 'Dags att swisha');
assert.match(inbox('p1').body, /Swisha 3 000 kr till Kim/);
const settleNote = JSON.parse(store.SETTLE_NOTIFIED);
assert.equal(settleNote.amount, 300000);
ok('debtor gets a swish nudge above the threshold');

// A small new expense does not nudge again
const before = pushedTo('p1');
save('tb', { type: 'utlagg', date: '2026-02-04', amount: 1000, store: 'Kiosk' });
assert.equal(pushedTo('p1'), before + 1);
assert.match(inbox('p1').body, /utlägg 10 kr på Kiosk/);
assert.deepEqual(JSON.parse(store.SETTLE_NOTIFIED), settleNote);
ok('no repeated nudge for a small change');

// Settling with Swish
s = save('ta', { type: 'swish', to: 'p2', amount: 300667 });
assert.equal(s.summary.settlement, null);
assert.equal(store.SETTLE_NOTIFIED, undefined);
ok('swish settles the difference');

// Confirming over a forecast keeps the same id
s = save('ta', { type: 'inkomst', month: '2026-03', forecast: 3500000 });
const forecastId = s.saved;
assert.deepEqual(s.summary.forecast, [{ month: '2026-03', amount: 1050000 }]);
s = save('ta', { type: 'inkomst', month: '2026-03', forecast: 3500000, amount: 3600000 });
assert.equal(s.saved, forecastId);
assert.equal(s.entries.filter((e) => e.type === 'inkomst' && e.person === 'p1' && e.month === '2026-03').length, 1);
ok('one income entry per person and month (upsert)');

// Missing incomes and reminders: nothing is asked before payday, and no forecasts
s = call('tb', { action: 'state' });
assert.equal(s.summary.payday, 25);
assert.deepEqual(s.summary.missing, []);
const sB = pushedTo('p2');
ctx.daily();
assert.equal(pushedTo('p2'), sB);
ok('before payday nothing is due, forecasts are never asked for');

clock = new Date('2026-03-26T08:00:00Z');
s = call('tb', { action: 'state' });
assert.deepEqual(s.summary.missing.map((m) => m.kind + ' ' + m.person + ' ' + m.month), ['bekräfta p2 2026-03']);
ctx.daily();
assert.equal(pushedTo('p2'), sB + 1);
assert.equal(inbox('p2').title, 'Påminnelse');
assert.match(inbox('p2').body, /Lägg in din inkomst för mars/);
ctx.daily();
assert.equal(pushedTo('p2'), sB + 1);
clock = new Date('2026-03-30T08:00:00Z');
ctx.daily();
assert.equal(pushedTo('p2'), sB + 2);
ok('after payday the month is due; reminder at most every 3 days');

// payday is a setting
clock = new Date('2026-04-02T08:00:00Z');
assert.equal(call('ta', { action: 'setSetting', key: 'löningsdag', value: '40' }).ok, false);
s = call('ta', { action: 'setSetting', key: 'löningsdag', value: '1' });
assert.equal(s.summary.payday, 1);
assert.ok(s.summary.missing.some((m) => m.person === 'p2' && m.month === '2026-04'));
s = call('ta', { action: 'setSetting', key: 'löningsdag', value: '25' });
assert.ok(s.summary.missing.some((m) => m.person === 'p2' && m.month === '2026-03'));
assert.ok(!s.summary.missing.some((m) => m.month === '2026-04'));
ok('payday setting moves when a month becomes due');

// Editing and deleting
const ica = s.entries.find((e) => e.store === 'ICA');
s = save('tb', { id: ica.id, type: 'utlagg', date: '2026-01-15', amount: 350000, store: 'ICA Maxi' });
assert.equal(s.entries.find((e) => e.id === ica.id).amount, 350000);
assert.equal(s.entries.find((e) => e.id === ica.id).changedBy, 'p2');
assert.match(queued('p1'), /ändrade utlägg 3 500 kr på ICA Maxi/);
s = call('ta', { action: 'delete', id: ica.id });
assert.ok(s.entries.find((e) => e.id === ica.id).deleted);
assert.equal(s.summary.pot.spent, 601000);
assert.equal(s.log[0].action, 'borttagen');
assert.equal(s.log[1].action, 'ändrad');
ok('edit and soft delete are logged and excluded from sums');

// The sheet keeps months and amounts as text
const header = sheets['Poster'][0];
const row = sheets['Poster'].find((r) => r[1] === 'inkomst' && r[4] === '2026-01' && r[2] === 'p1');
assert.equal(row[header.indexOf('månad')], '2026-01');
assert.equal(row[header.indexOf('belopp')], '40000.00');
ok('sheet stores readable text (2026-01, 40000.00)');

// Gaps when someone deletes a row in the sheet by hand
sheets['Poster'].splice(3, 1);
s = call('ta', { action: 'state' });
assert.deepEqual(s.summary.gaps, [3]);
ok('missing id is reported as a gap');

// Validation
for (const [entry, msg] of [
  [{ type: 'utlagg', date: '2026-13-01', amount: 100 }, /datum/],
  [{ type: 'utlagg', date: '2026-01-01', amount: 0 }, /belopp/],
  [{ type: 'inkomst', month: '2026-01' }, /prognos eller faktisk/],
  [{ type: 'swish', to: 'p1', amount: 100 }, /mottagare/],
  [{ type: 'procent', month: '2026-01', amount: 20000 }, /0–100/],
  [{ type: 'hack' }, /posttyp/],
]) {
  const r = save('ta', entry);
  assert.equal(r.ok, false);
  assert.match(r.error, msg);
}
ok('invalid entries are rejected with a Swedish message');

// Settings
s = call('ta', { action: 'setSetting', key: 'namn:p2', value: 'Kim' });
assert.equal(s.people.find((p) => p.key === 'p2').name, 'Kim');
s = call('ta', { action: 'setSetting', key: 'swish:p2', value: '070-123 45 67' });
assert.equal(s.people.find((p) => p.key === 'p2').swish, '0701234567');
s = call('ta', { action: 'setSetting', key: 'tröskel', value: '250' });
assert.equal(s.threshold, 25000);
assert.equal(call('ta', { action: 'setSetting', key: 'TOKENS', value: 'x' }).ok, false);
ok('settings: names, swish numbers, threshold; unknown keys refused');

// Reminders trigger
assert.equal(s.reminders, false);
s = call('ta', { action: 'installReminders' });
assert.equal(s.reminders, true);
call('ta', { action: 'installReminders' });
assert.equal(triggers.length, 1);
ok('daily trigger installs once');

// Splitting rounds to whole öre and adds up
assert.deepEqual(ctx.Ledger.splitByWeight(100, [1, 1, 1]), [34, 33, 33]);
assert.deepEqual(ctx.Ledger.splitByWeight(1000, [0, 0]), [500, 500]);
assert.equal(ctx.kr(123456789), '1 234 567,89 kr');
assert.equal(ctx.kr(-50000), '−500 kr');
ok('rounding and formatting');

// Money back (a cancelled booking): back in the pot, and the one who got it holds it
{
  const g = createAppsScript({ dir: path.join(import.meta.dirname, '..', '..', 'backend'), now: () => new Date('2026-06-28T08:00:00Z'), fetchStub: () => ({ status: 201, body: '' }) });
  g.store.TOKENS = JSON.stringify({ ta: 'p1', tb: 'p2' });
  const c = (t, body) => JSON.parse(g.ctx.doPost({ postData: { contents: JSON.stringify({ token: t, ...body }) } }).getContent());
  c('ta', { action: 'save', entry: { type: 'procent', month: '2026-06', amount: 1000 } });
  c('ta', { action: 'save', entry: { type: 'inkomst', month: '2026-06', amount: 3000000 } });
  c('tb', { action: 'save', entry: { type: 'inkomst', month: '2026-06', amount: 3000000 } });
  let r = c('tb', { action: 'save', entry: { type: 'utlagg', amount: 200000, store: 'Hotell' } });
  assert.equal(r.summary.pot.left, 400000);
  assert.deepEqual(r.summary.settlement, { from: 'p1', to: 'p2', amount: 100000 });
  r = c('ta', { action: 'save', entry: { type: 'aterbetalning', amount: 200000, store: 'Hotell' } });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.summary.pot.spent, 0);
  assert.equal(r.summary.pot.left, 600000);
  const p1 = r.summary.persons.find((p) => p.key === 'p1');
  assert.equal(p1.paid, -200000);
  assert.deepEqual(r.summary.persons.map((p) => p.potHeld), [500000, 100000]);
  assert.match(JSON.parse(g.store.INBOX).p2.at(-1).body, /pengar tillbaka 2 000 kr från Hotell till/);
  const matches = (st) => {
    const last = st.summary.timeline.at(-1);
    assert.deepEqual(last.pot, st.summary.pot);
    assert.deepEqual(last.persons, st.summary.persons.map((p) => ({ key: p.key, potHeld: p.potHeld, potShare: p.potShare, balance: p.balance })));
  };
  matches(r);
  const [was, is] = r.summary.timeline.slice(-2);
  assert.deepEqual(is.persons.map((p, i) => p.potHeld - was.persons[i].potHeld), [200000, 0]);
  const sw = c('ta', { action: 'save', entry: { type: 'swish', from: 'p1', to: 'p2', amount: 200000 } });
  matches(sw);
  assert.equal(sw.summary.timeline.at(-1).amount, 0);
  const gone = c('ta', { action: 'delete', id: sw.saved });
  matches(gone);
  assert.equal(gone.summary.timeline.length, r.summary.timeline.length);
  assert.deepEqual(r.summary.settlement, { from: 'p1', to: 'p2', amount: 200000 });
  assert.equal(c('ta', { action: 'save', entry: { type: 'aterbetalning', amount: -5 } }).ok, false);
  // a purchase with a misread year must not make the app ask for incomes since then
  assert.deepEqual(c('ta', { action: 'save', entry: { type: 'utlagg', date: '2020-12-20', amount: 100 } }).summary.missing, []);
  ok('money back returns to the pot; the one who got it owes it');
}

// Fixed monthly income: counts as confirmed, can be overridden per month, can end
{
  const g = createAppsScript({ dir: path.join(import.meta.dirname, '..', '..', 'backend'), now: () => new Date('2026-06-15T08:00:00Z'), fetchStub: () => ({ status: 201, body: '' }) });
  g.store.TOKENS = JSON.stringify({ ta: 'p1', tb: 'p2' });
  const c = (t, body) => JSON.parse(g.ctx.doPost({ postData: { contents: JSON.stringify({ token: t, ...body }) } }).getContent());
  c('ta', { action: 'save', entry: { type: 'procent', month: '2026-01', amount: 2000 } });
  let r = c('ta', { action: 'save', entry: { type: 'aterkommande', month: '2026-03', amount: 3000000 } });
  assert.equal(r.ok, true, r.error);
  const ruleId = r.saved;
  // a double tap sends the same fixed income again: no second rule
  r = c('ta', { action: 'save', entry: { type: 'aterkommande', month: '2026-03', amount: 3000000 } });
  assert.equal(r.saved, ruleId);
  assert.equal(r.entries.filter((e) => e.type === 'aterkommande').length, 1);
  const alex = (st) => st.summary.persons.find((p) => p.key === 'p1');
  // 15 June, payday 25: March..May confirmed at 30 000 → 3 × 6 000 owed, June still a forecast
  assert.equal(alex(r).income, 9000000);
  assert.equal(alex(r).owed, 1800000);
  assert.deepEqual(r.summary.missing.filter((m) => m.person === 'p1'), []);
  assert.deepEqual(r.summary.fixed.filter((f) => f.confirmed).map((f) => f.month), ['2026-03', '2026-04', '2026-05']);
  assert.deepEqual(r.summary.timeline.map((t) => [t.id, t.date]), [[ruleId, '2026-03-25'], [ruleId, '2026-04-25'], [ruleId, '2026-05-25']]);
  assert.equal(r.summary.forecast.find((f) => f.month === '2026-06').amount, 600000);
  assert.deepEqual(c('ta', { action: 'setSetting', key: 'löningsdag', value: '15' }).summary.fixed.filter((f) => f.confirmed).map((f) => f.month), ['2026-03', '2026-04', '2026-05', '2026-06']);
  c('ta', { action: 'setSetting', key: 'löningsdag', value: '25' });
  // Holiday pay in May overrides that month only
  r = c('ta', { action: 'save', entry: { type: 'inkomst', month: '2026-05', amount: 4500000 } });
  assert.equal(alex(r).income, 10500000);
  // A forecast alone does not replace the fixed income for a past month
  r = c('ta', { action: 'save', entry: { type: 'inkomst', month: '2026-04', forecast: 1000000 } });
  assert.equal(alex(r).income, 10500000);
  // End the rule in April: May (explicit) stays, June disappears and becomes missing
  r = c('ta', { action: 'save', entry: { id: ruleId, type: 'aterkommande', month: '2026-03', endMonth: '2026-04', amount: 3000000 } });
  assert.equal(alex(r).income, 3000000 * 2 + 4500000);
  assert.ok(!r.summary.missing.some((m) => m.month === '2026-06'));
  assert.ok(c('ta', { action: 'setSetting', key: 'löningsdag', value: '10' }).summary.missing.some((m) => m.person === 'p1' && m.month === '2026-06'));
  c('ta', { action: 'setSetting', key: 'löningsdag', value: '25' });
  assert.equal(r.summary.forecast.some((f) => f.month === '2026-07'), false);
  // The daily reminder leaves fixed months alone
  r = c('ta', { action: 'save', entry: { id: ruleId, type: 'aterkommande', month: '2026-03', endMonth: '', amount: 3000000 } });
  assert.equal(r.summary.missing.filter((m) => m.person === 'p1').length, 0);
  assert.equal(c('ta', { action: 'save', entry: { type: 'aterkommande', month: '2026-05', endMonth: '2026-04', amount: 1 } }).ok, false);
  // Older sheets get the new column header
  const hdr = g.sheets['Poster'][0];
  assert.ok(hdr.includes('slutmånad') && hdr.includes('kvittobild'));
  assert.equal(g.sheets['Poster'].find((row) => row[0] === String(ruleId))[hdr.indexOf('slutmånad')], '');
  // no percentage for a month: one problem per month, not per income
  {
    const g2 = createAppsScript({ dir: path.join(import.meta.dirname, '..', '..', 'backend'), now: () => new Date('2026-11-29T08:00:00Z'), fetchStub: () => ({ status: 201, body: '' }) });
    g2.store.TOKENS = JSON.stringify({ ta: 'p1', tb: 'p2' });
    const c2 = (t, body) => JSON.parse(g2.ctx.doPost({ postData: { contents: JSON.stringify({ token: t, ...body }) } }).getContent());
    c2('ta', { action: 'save', entry: { type: 'aterkommande', month: '2026-11', amount: 6700000 } });
    const r2 = c2('tb', { action: 'save', entry: { type: 'inkomst', month: '2026-11', amount: 1800000 } });
    assert.deepEqual(r2.summary.problems, [{ kind: 'procent', month: '2026-11', text: 'Ingen procentsats gäller för 2026-11' }]);
  }
  ok('fixed monthly income: confirmed, overridable, can end, no reminders');
}

// Moving data from name keys to neutral keys
{
  const g = createAppsScript({ dir: path.join(import.meta.dirname, '..', '..', 'backend'), fetchStub: () => ({ status: 201, body: '' }) });
  g.store.TOKENS = JSON.stringify({ ta: 'Alex', tb: 'Kim' });
  g.store.SUBSCRIPTIONS = JSON.stringify({ e1: { user: 'Alex', subscription: { endpoint: 'https://push.example/a' } } });
  const c = (t, body) => JSON.parse(g.ctx.doPost({ postData: { contents: JSON.stringify({ token: t, ...body }) } }).getContent());
  c('ta', { action: 'setSetting', key: 'swish:Kim', value: '0701234567' });
  c('ta', { action: 'save', entry: { type: 'swish', to: 'Kim', amount: 100 } });
  assert.equal(c('tb', { action: 'renamePeople', map: { Alex: 'p1', Kim: 'p2' } }).ok, false);
  const r = c('ta', { action: 'renamePeople', map: { Alex: 'p1', Kim: 'p2' } });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.me, 'p1');
  assert.deepEqual(JSON.parse(g.store.TOKENS), { ta: 'p1', tb: 'p2' });
  assert.equal(JSON.parse(g.store.SUBSCRIPTIONS).e1.user, 'p1');
  assert.equal(r.people.find((p) => p.key === 'p2').swish, '0701234567');
  const sw = r.entries.find((e) => e.type === 'swish');
  assert.deepEqual([sw.from, sw.to, sw.createdBy], ['p1', 'p2', 'p1']);
  ok('renamePeople moves tokens, subscriptions, settings and rows to new keys');
}

// Receipt photos go to Drive; items can be edited after saving
{
  const lines = [{ text: 'Mjölk', amount: 18.95, type: 'vara' }, { text: 'TOTAL 18,95', amount: 18.95, type: 'total' }];
  const drive = createFakeDrive();
  const g = createAppsScript({
    dir: path.join(import.meta.dirname, '..', '..', 'backend'),
    fetchStub: (url, opts) => url.includes('generativelanguage')
      ? { status: 200, body: JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ store: 'ICA', lines }) }] } }] }) }
      : drive.handle(url, opts) || { status: 201, body: '' },
  });
  g.store.TOKENS = JSON.stringify({ ta: 'p1', tb: 'p2' });
  g.store.GEMINI_KEY = 'x';
  const c = (t, body) => JSON.parse(g.ctx.doPost({ postData: { contents: JSON.stringify({ token: t, ...body }) } }).getContent());
  const jpeg = Buffer.from('fake jpeg bytes').toString('base64');
  const scan = c('ta', { action: 'scanReceipt', image: jpeg, mime: 'image/jpeg' });
  assert.equal(scan.ok, true, scan.error);
  assert.match(scan.receiptFile, /^file[0-9a-f]+$/);
  assert.equal(scan.receipt.store, 'ICA');
  assert.equal([...drive.files.keys()].filter((k) => k.startsWith('file')).length, 1);
  assert.equal([...drive.files.values()][0].meta.name, 'Delad ekonomi – kvitton');
  // A photo is only served once an entry refers to it
  assert.equal(c('tb', { action: 'receiptImage', id: scan.receiptFile }).ok, false);
  let r = c('ta', { action: 'save', entry: { type: 'utlagg', date: '2026-04-01', store: 'ICA', amount: 1895, receipt: scan.receiptFile, items: [{ name: 'Mjölk', price: 1895, shared: true }] } });
  assert.equal(r.ok, true, r.error);
  const id = r.saved;
  const img = c('tb', { action: 'receiptImage', id: scan.receiptFile });
  assert.equal(img.ok, true, img.error);
  assert.equal(Buffer.from(img.data, 'base64').toString(), 'fake jpeg bytes');
  assert.equal(img.mime, 'image/jpeg');
  // The other person edits the items: renames, adds one, marks it private
  const e = r.entries.find((x) => x.id === id);
  r = c('tb', { action: 'save', entry: { ...e, amount: 1895, items: [{ name: 'Mjölk 3%', price: 1895, shared: true }, { name: 'Godis', price: 2500, shared: false, evil: '<x>' }] } });
  assert.equal(r.ok, true, r.error);
  const edited = r.entries.find((x) => x.id === id);
  assert.deepEqual(edited.items, [{ name: 'Mjölk 3%', price: 1895, shared: true }, { name: 'Godis', price: 2500, shared: false }]);
  // A partly shared item keeps its percentage; values that mean all, nothing or nonsense are dropped
  r = c('tb', { action: 'save', entry: { ...edited, amount: 190, items: [
    { name: 'a', price: 1895, shared: true, percent: 10 }, { name: 'b', price: 1, shared: true, percent: 12.345 },
    { name: 'c', price: 1, shared: true, percent: 100 }, { name: 'd', price: 1, shared: true, percent: -5 },
    { name: 'e', price: 1, shared: true, percent: 'x' }, { name: 'f', price: 1, shared: false, percent: 10 }] } });
  assert.deepEqual(r.entries.find((x) => x.id === id).items.map((i) => i.percent), [10, 12.35, undefined, undefined, undefined, undefined]);
  const { potPart } = await import('../../app/receipt.js');
  assert.deepEqual([{ price: 1895, shared: true, percent: 10 }, { price: 1895, shared: true }, { price: 1895, shared: false, percent: 10 }, { price: -1000, shared: true, percent: 25 }].map(potPart), [190, 1895, 0, -250]);
  assert.equal(edited.receipt, scan.receiptFile);
  assert.equal(edited.changedBy, 'p2');
  assert.equal(c('ta', { action: 'receiptImage', id: 'nope-nope-nope' }).ok, false);
  ok('receipt photo stored in Drive, served for its entry; items editable after saving');
}

// New login links: own anytime, someone else's only as admin; old token dies at once
{
  const g = createAppsScript({ dir: path.join(import.meta.dirname, '..', '..', 'backend'), fetchStub: () => ({ status: 201, body: '' }) });
  g.store.TOKENS = JSON.stringify({ ta: 'p1', tb: 'p2' });
  const c = (t, body) => JSON.parse(g.ctx.doPost({ postData: { contents: JSON.stringify({ token: t, ...body }) } }).getContent());
  assert.equal(c('ta', { action: 'state' }).admin, 'p1');
  // p2 may not replace p1's link
  assert.match(c('tb', { action: 'rotateToken', person: 'p1' }).error, /administratören/);
  // p2 replaces their own
  let r = c('tb', { action: 'rotateToken' });
  assert.equal(r.ok, true, r.error);
  assert.match(r.newToken, /^[A-Za-z0-9]{22}$/);
  assert.equal(c('tb', { action: 'state' }).ok, false);
  assert.equal(c(r.newToken, { action: 'state' }).me, 'p2');
  // the admin replaces p2's again (lost phone)
  const r2 = c('ta', { action: 'rotateToken', person: 'p2' });
  assert.equal(r2.newTokenFor, 'p2');
  assert.equal(c(r.newToken, { action: 'state' }).ok, false);
  assert.equal(c(r2.newToken, { action: 'state' }).me, 'p2');
  assert.equal(Object.values(JSON.parse(g.store.TOKENS)).filter((p) => p === 'p2').length, 1);
  assert.equal(c('ta', { action: 'state' }).log[0].action, 'ny inloggning');
  assert.doesNotMatch(JSON.stringify(g.sheets['Logg']), new RegExp(r2.newToken));
  ok('login links can be replaced; old token stops working; not logged');

  // push subscriptions only to real push services
  assert.equal(c('ta', { action: 'subscribe', subscription: { endpoint: 'https://evil.example/x' } }).ok, false);
  assert.equal(c('ta', { action: 'subscribe', subscription: { endpoint: 'https://fcm.googleapis.com.evil.example/x' } }).ok, false);
  assert.equal(c('ta', { action: 'subscribe', subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' } }).ok, true);
  assert.equal(c('ta', { action: 'subscribe', subscription: { endpoint: 'https://web.push.apple.com/QAbc' } }).ok, true);
  assert.equal(c('ta', { action: 'subscribe', subscription: { endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/x' } }).ok, true);
  ok('push subscriptions only to known push services');
  // replacing tokens keeps the order of people and the admin
  const r3 = c('ta', { action: 'rotateToken' });
  assert.deepEqual(r3.people.map((p) => p.key), ['p1', 'p2']);
  assert.equal(r3.admin, 'p1');
}

// Each push fetches its own message, oldest first
store.INBOX = JSON.stringify({});
call('tb', { action: 'save', entry: { type: 'utlagg', date: '2026-04-01', amount: 100, store: 'A' } });
call('tb', { action: 'save', entry: { type: 'utlagg', date: '2026-04-01', amount: 200, store: 'B' } });
assert.match(call('ta', { action: 'inbox' }).message.body, /på A /);
assert.match(call('ta', { action: 'inbox' }).message.body, /på B /);
assert.equal(call('ta', { action: 'inbox' }).message.title, 'Ekonomi');
ok('notification messages are queued, oldest first');

{
  const { receiptDate } = await import('../../app/receipt.js');
  assert.deepEqual(receiptDate('2026-12-20', '2026-12-21'), { date: '2026-12-20', doubt: '' });
  assert.deepEqual(receiptDate('2020-12-20', '2026-12-21'), { date: '2026-12-21', doubt: '2020-12-20' });
  assert.deepEqual(receiptDate('2027-12-20', '2026-12-21'), { date: '2026-12-21', doubt: '2027-12-20' });
  assert.deepEqual(receiptDate('', '2026-12-21'), { date: '2026-12-21', doubt: '' });
  ok('an unlikely receipt date is replaced by today and flagged');
}

// The dev test page's actions still work
assert.equal(call('ta', { action: 'inbox' }).ok, true);
assert.equal(call('ta', { action: 'testPush' }).ok, true);
ok('dev page actions still answer');

console.log('ALL OK');
