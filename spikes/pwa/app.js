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

async function api(body) {
  const res = await fetch($('api').value.trim(), { method: 'POST', body: JSON.stringify({ ...body, token: $('token').value.trim() }) });
  return res.json();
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

// ---------- 3. Receipt OCR ----------
const SKIP = /(totalt|att betala|summa|moms|netto|brutto|kort|kontant|växel|betalat|bankkort|debit|kvitto|org\.?nr|tel|datum|kassa|ref|köp|erhållen|avrund)/i;
const TOTAL = /(totalt|att betala|summa\b)/i;
const PRICE = /(-?\s?\d{1,5}\s?[.,]\s?\d{2})\s*[A-Z*]?\s*$/;

function parseReceipt(text) {
  const items = [];
  let total = null;
  for (const raw of text.split('\n')) {
    const l = raw.trim();
    const m = l.match(PRICE);
    if (!m) continue;
    const price = Number(m[1].replace(/\s/g, '').replace(',', '.'));
    if (TOTAL.test(l)) { total ??= price; continue; }
    if (total !== null) continue;
    if (SKIP.test(l)) continue;
    const name = l.slice(0, m.index).replace(/\s+\d+\s*(st|x|\*)\s*\*?\s*\d+[.,]\d{2}\s*$/i, '').trim();
    if (price < 0 && items.length && /rabatt|avdrag|pris|-/i.test(name || '-')) {
      items[items.length - 1].price += price;
      items[items.length - 1].name += ' (rabatt)';
      continue;
    }
    if (!name) continue;
    items.push({ name, price, shared: true });
  }
  return { items, total };
}

function renderItems(parsed) {
  const box = $('items');
  box.innerHTML = '';
  parsed.items.forEach((it) => {
    const row = document.createElement('label');
    row.className = 'item';
    row.innerHTML = '<input type="checkbox" checked><span class="name"></span><span class="price"></span>';
    row.querySelector('.name').textContent = it.name;
    row.querySelector('.price').textContent = it.price.toFixed(2).replace('.', ',');
    row.querySelector('input').onchange = (e) => { it.shared = e.target.checked; sum(); };
    box.append(row);
  });
  function sum() {
    const shared = parsed.items.filter((i) => i.shared).reduce((s, i) => s + i.price, 0);
    const all = parsed.items.reduce((s, i) => s + i.price, 0);
    const mismatch = parsed.total !== null && Math.abs(all - parsed.total) > 0.005;
    $('total').textContent = `Gemensamt: ${shared.toFixed(2)} kr · Varor totalt: ${all.toFixed(2)} kr · Kvittots total: ${parsed.total ?? '?'} kr` + (mismatch ? ' ⚠ stämmer inte' : ' ✓');
  }
  sum();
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

$('receipt').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const st = $('ocrStatus');
  st.textContent = 'Läser kvittot…';
  const t0 = performance.now();
  try {
    const canvas = await downscale(file, 2000);
    $('preview').src = canvas.toDataURL('image/jpeg', 0.6);
    $('preview').hidden = false;
    const worker = await Tesseract.createWorker('swe', 1, {
      logger: (m) => { if (m.status) st.textContent = `${m.status} ${Math.round((m.progress || 0) * 100)} %`; },
    });
    const { data } = await worker.recognize(canvas);
    await worker.terminate();
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    st.textContent = `Klart på ${secs} s (säkerhet ${Math.round(data.confidence)} %)`;
    $('raw').textContent = data.text;
    const parsed = parseReceipt(data.text);
    renderItems(parsed);
    if (isHarness()) {
      fetch(location.origin + '/sample', { method: 'POST', body: JSON.stringify({ text: data.text, confidence: data.confidence, secs, parsed, image: (await downscale(file, 1600)).toDataURL('image/jpeg', 0.8) }) });
    }
  } catch (err) {
    st.textContent = 'Fel: ' + err.message;
  }
};
