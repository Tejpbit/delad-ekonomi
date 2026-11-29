const $ = (id) => document.getElementById(id);
const isHarness = () => $('api').value.startsWith(location.origin);

function load(key, fallback) {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}

$('api').value = load('api', window.EKONOMI_API || location.origin + '/exec');
$('token').value = load('token', '');
const hashToken = new URLSearchParams(location.hash.slice(1)).get('token');
if (hashToken) {
  $('token').value = hashToken;
  saveConfig();
}
$('swNum').value = load('swNum', '');

async function saveConfig() {
  try {
    localStorage.setItem('api', $('api').value.trim());
    localStorage.setItem('token', $('token').value.trim());
  } catch {}
  const cache = await caches.open('config');
  await cache.put('/config', new Response(JSON.stringify({ api: $('api').value.trim(), token: $('token').value.trim() })));
}

async function api(body, timeoutMs = 90000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch($('api').value.trim(), { method: 'POST', body: JSON.stringify({ ...body, token: $('token').value.trim() }), signal: ctrl.signal });
    return await res.json();
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(`inget svar på ${timeoutMs / 1000} s`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function line(el, text, cls) {
  const d = document.createElement('div');
  d.textContent = text;
  if (cls) d.className = cls;
  el.prepend(d);
}

$('save').onclick = async () => { await saveConfig(); line($('pushLog'), 'Sparat', 'ok'); };

// ---------- 1. Push ----------
function b64urlToBytes(s) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

async function showPushStatus() {
  const s = $('pushStatus');
  s.innerHTML = '';
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
  const sub = reg && reg.pushManager ? await reg.pushManager.getSubscription() : null;
  [
    ['Service worker', 'serviceWorker' in navigator],
    ['PushManager', 'PushManager' in window],
    ['Öppnad från hemskärmen', standalone],
    ['Tillstånd: ' + (window.Notification ? Notification.permission : 'saknas'), window.Notification && Notification.permission === 'granted'],
    ['Prenumeration', !!sub],
  ].forEach(([t, ok]) => line(s, (ok ? '✓ ' : '✗ ') + t, ok ? 'ok' : 'bad'));
  s.append(...[...s.children].reverse());
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').then(showPushStatus);
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data.type === 'push') line($('pushLog'), `Push mottagen ${e.data.at.slice(11, 19)}: ${e.data.msg.title} – ${e.data.msg.body}`, 'ok');
  });
} else {
  showPushStatus();
}

$('enablePush').onclick = async () => {
  try {
    await saveConfig();
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('tillstånd: ' + perm);
    const info = await (await fetch($('api').value.trim())).json();
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (sub) await sub.unsubscribe();
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(info.vapidPublicKey) });
    const r = await api({ action: 'subscribe', subscription: sub.toJSON() });
    if (!r.ok) throw new Error(r.error);
    line($('pushLog'), `Prenumererar som ${r.user} via ${new URL(sub.endpoint).host}`, 'ok');
  } catch (e) {
    line($('pushLog'), 'Fel: ' + e.message, 'bad');
  }
  showPushStatus();
};

$('testPush').onclick = async () => {
  try {
    const r = await api({ action: 'testPush' });
    if (!r.ok) throw new Error(r.error);
    r.results.forEach((x) => line($('pushLog'), `Skickad till ${new URL(x.endpoint).host}: HTTP ${x.status} ${x.body}`, x.status === 201 ? 'ok' : 'bad'));
    if (!r.results.length) line($('pushLog'), 'Inga prenumerationer för denna token', 'bad');
  } catch (e) {
    line($('pushLog'), 'Fel: ' + e.message, 'bad');
  }
};

$('delayedPush').onclick = async () => {
  line($('pushLog'), 'Notis kommer om 30 s – stäng appen och lås telefonen nu', 'ok');
  if (isHarness()) {
    await fetch(location.origin + '/delayed-push', { method: 'POST', body: JSON.stringify({ token: $('token').value.trim(), seconds: 30 }) });
  } else {
    api({ action: 'delayedPush', seconds: 30 }).catch(() => {});
  }
};

// ---------- 2. Swish ----------
function swishLinks() {
  const num = $('swNum').value.replace(/[^\d]/g, '');
  const amt = $('swAmt').value.replace(',', '.');
  const msg = $('swMsg').value;
  try { localStorage.setItem('swNum', num); } catch {}
  const data = { version: 1, payee: { value: num }, amount: { value: Number(amt) }, message: { value: msg, editable: true } };
  $('swLinkA').href = 'swish://payment?data=' + encodeURIComponent(JSON.stringify(data));
  $('swLinkB').href = 'https://app.swish.nu/1/p/sw/?' + new URLSearchParams({ sw: num, amt, cur: 'SEK', msg, src: 'url' });
}
['swNum', 'swAmt', 'swMsg'].forEach((id) => $(id).addEventListener('input', swishLinks));
swishLinks();

// ---------- 3. Receipt (Gemini via Apps Script) ----------
const kr = (v) => v.toFixed(2).replace('.', ',');

const ore = (v) => Math.round(v * 100);

// Gemini returns the receipt's lines as printed and only classifies them.
// An item is its 'vara' line plus the 'detalj' lines under it; its price is the first
// amount in that group (later amounts are subtotals after discount). Discount and
// deposit lines belong to the nearest item above. Nothing after the first total is
// part of the purchase (VAT, payment, repeated discount info).
function itemsFromLines(lines) {
  const items = [];
  let current = null;
  let total = null;
  const own = (l, price) => items.push({ name: l.text, price, discount: 0, pant: 0, uncertain: !!l.uncertain, shared: true });
  for (const l of lines) {
    const amount = l.amount == null ? null : ore(l.amount);
    if (l.type === 'total') {
      if (amount !== null) { total = amount; break; }
      continue;
    }
    switch (l.type) {
      case 'vara':
        current = { name: l.text, details: [], price: amount ?? 0, discount: 0, pant: 0, uncertain: !!l.uncertain, needsAmount: amount === null, shared: true };
        items.push(current);
        break;
      case 'detalj':
        if (!current) break;
        current.details.push(l.text);
        if (amount !== null && current.needsAmount) {
          current.price = amount;
          current.needsAmount = false;
          current.uncertain ||= !!l.uncertain;
        }
        break;
      case 'rabatt':
        if (amount === null) break;
        if (current) { current.price -= Math.abs(amount); current.discount += Math.abs(amount); }
        else own(l, -Math.abs(amount));
        break;
      case 'kvittorabatt':
        if (amount !== null) own(l, -Math.abs(amount));
        break;
      case 'pant':
        if (amount === null) break;
        if (current) { current.price += amount; current.pant += amount; }
        else own(l, amount);
        break;
      case 'avrundning':
        if (amount !== null) own(l, amount);
        break;
    }
  }
  for (const it of items) if (it.needsAmount) it.uncertain = true;
  return { items, total };
}

function renderItems(receipt) {
  const { items, total } = itemsFromLines(receipt.lines);
  const box = $('items');
  box.innerHTML = '';
  items.forEach((it) => {
    const row = document.createElement('label');
    row.className = 'item';
    row.innerHTML = '<input type="checkbox" checked><span class="name"></span><span class="price"></span>';
    const extra = [];
    if (it.discount) extra.push(`rabatt ${kr(it.discount / 100)}`);
    if (it.pant) extra.push(`inkl. pant ${kr(it.pant / 100)}`);
    if (it.uncertain) extra.push('⚠ osäker');
    row.querySelector('.name').textContent = it.name + (extra.length ? ` (${extra.join(', ')})` : '');
    row.querySelector('.price').textContent = kr(it.price / 100);
    row.querySelector('input').onchange = (e) => { it.shared = e.target.checked; sum(); };
    box.append(row);
  });
  function sum() {
    const shared = items.filter((i) => i.shared).reduce((s, i) => s + i.price, 0);
    const all = items.reduce((s, i) => s + i.price, 0);
    const check = total === null ? '(ingen total hittad)' : all === total ? '✓' : `⚠ skiljer ${kr((all - total) / 100)} kr`;
    $('total').textContent = `Gemensamt: ${kr(shared / 100)} kr · Varor totalt: ${kr(all / 100)} kr · Kvittots total: ${total === null ? '?' : kr(total / 100)} kr ${check}`;
  }
  sum();
}

function renderLines(lines) {
  $('raw').textContent = lines
    .map((l) => `${l.type.padEnd(12)} ${l.amount == null ? ''.padStart(9) : kr(l.amount).padStart(9)}${l.uncertain ? ' ⚠' : '  '}  ${l.text}`)
    .join('\n');
}

async function downscale(file, max) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}

async function onReceiptPicked(e) {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const st = $('ocrStatus');
  st.textContent = 'Skickar till Gemini…';
  $('items').innerHTML = '';
  $('total').textContent = '';
  const t0 = performance.now();
  try {
    const dataUrl = (await downscale(file, 1600)).toDataURL('image/jpeg', 0.85);
    $('preview').src = dataUrl;
    $('preview').hidden = false;
    const r = await api({ action: 'scanReceipt', image: dataUrl.split(',')[1], mime: 'image/jpeg' });
    if (!r.ok) throw new Error(r.error);
    st.textContent = `Klart på ${((performance.now() - t0) / 1000).toFixed(1)} s med ${r.model}` + (r.receipt.store ? ` · ${r.receipt.store}` : '') + (r.receipt.date ? ` ${r.receipt.date}` : '');
    renderLines(r.receipt.lines);
    renderItems(r.receipt);
  } catch (err) {
    st.textContent = 'Fel: ' + err.message;
  }
}

$('receipt').onchange = onReceiptPicked;
$('receiptCamera').onchange = onReceiptPicked;
