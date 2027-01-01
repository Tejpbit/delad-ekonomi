import { itemsFromLines, potPart, receiptDate } from './receipt.js?v=__VERSION__';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const view = $('#view');

const MONTHS = ['januari', 'februari', 'mars', 'april', 'maj', 'juni', 'juli', 'augusti', 'september', 'oktober', 'november', 'december'];
const svg = (d, w = 20, sw = 2) => `<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const IC = {
  home: svg('<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/>', 22),
  chart: svg('<path d="M4 19V9"/><path d="M10 19V5"/><path d="M16 19v-7"/><path d="M22 19H2"/>', 22),
  plus: svg('<path d="M12 5v14"/><path d="M5 12h14"/>', 24, 2.4),
  history: svg('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>', 22),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2v3"/><path d="M12 19v3"/><path d="m4.9 4.9 2.1 2.1"/><path d="m17 17 2.1 2.1"/><path d="M2 12h3"/><path d="M19 12h3"/><path d="m4.9 19.1 2.1-2.1"/><path d="m17 7 2.1-2.1"/>', 16, 2.2),
  refresh: svg('<path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 4v5h-5"/>', 20),
  receipt: svg('<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6"/><path d="M9 12h6"/>'),
  briefcase: svg('<rect x="3" y="7" width="18" height="13" rx="3"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>'),
  repeat: svg('<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>'),
  refund: svg('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
  swish: svg('<path d="M7 17 17 7"/><path d="M8 7h9v9"/>', 18, 2.2),
  percent: svg('<path d="M19 5 5 19"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/>'),
  calendar: svg('<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18"/><path d="M8 3v4"/><path d="M16 3v4"/>', 18),
  alert: svg('<circle cx="12" cy="12" r="9"/><path d="M12 8v4"/><path d="M12 16h.01"/>', 18),
  chevron: svg('<path d="m9 6 6 6-6 6"/>', 18),
  check: svg('<path d="M20 6 9 17l-5-5"/>', 14, 2.6),
  camera: svg('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>', 20),
  pencil: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13 7 4 4"/>', 18),
  image: svg('<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>', 18),
};
const TYPE_ICON = { utlagg: 'receipt', aterbetalning: 'refund', inkomst: 'briefcase', aterkommande: 'repeat', swish: 'swish', procent: 'percent' };
function iconFor(e) {
  const who = e.type === 'swish' ? 'ok' : e.type === 'procent' ? '' : personClass(e.person || e.createdBy) === 'b' ? 'b' : '';
  return `<span class="ico ${who}">${IC[TYPE_ICON[e.type]] || ''}</span>`;
}
const TYPE_NAME = { utlagg: 'Utlägg', aterbetalning: 'Pengar tillbaka', inkomst: 'Inkomst', aterkommande: 'Fast inkomst', swish: 'Swish', procent: 'Procentsats' };

let S = null;
let scanned = null;

// ---------- storage ----------
function load(key, fallback = '') {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}
function store(key, value) {
  try { localStorage.setItem(key, value); } catch {}
}

const apiUrl = () => load('api', window.EKONOMI_API || location.origin + '/exec');
const token = () => load('token');

if (location.hash.startsWith('#token=')) {
  store('token', decodeURIComponent(location.hash.slice(7)));
  history.replaceState(null, '', location.pathname + '#/');
}

// ---------- platform ----------
const UA = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(UA);
const isIOSSafari = isIOS && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(UA);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  if (S) render();
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  store('installHidden', '1');
  if (S) render();
});

// ---------- formatting ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function kr(ore, { sign = false } = {}) {
  if (ore === null || ore === undefined) return '–';
  const neg = ore < 0;
  const abs = Math.abs(ore);
  const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const dec = abs % 100;
  return (neg ? '−' : sign && ore > 0 ? '+' : '') + whole + (dec ? ',' + String(dec).padStart(2, '0') : '') + ' kr';
}

function parseKr(text) {
  const s = String(text ?? '').replace(/\s|kr/gi, '').replace(',', '.');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

const krInput = (ore) => (ore === null || ore === undefined ? '' : (ore / 100).toFixed(2).replace('.', ',').replace(/,00$/, ''));
const monthName = (m, withYear = false) => MONTHS[Number(m.slice(5, 7)) - 1] + (withYear || m.slice(0, 4) !== S.today.slice(0, 4) ? ' ' + m.slice(0, 4) : '');
const Month = (m) => monthName(m).replace(/^./, (c) => c.toUpperCase());
function addMonths(m, k) {
  const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + k, 1));
  return d.toISOString().slice(0, 7);
}
const nameOf = (key) => S.people.find((p) => p.key === key)?.name || key;
const other = () => S.people.find((p) => p.key !== S.me);
const personClass = (key) => (S.people[0]?.key === key ? 'a' : 'b');
function dateLabel(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1].slice(0, 3)}${y !== S.today.slice(0, 4) ? ' ' + y : ''}`;
}

// ---------- ui helpers ----------
let toastTimer;
function toast(text, bad = false) {
  const t = $('#toast');
  t.textContent = text;
  t.className = 'toast' + (bad ? ' bad' : '');
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), bad ? 6000 : 3000);
}

function dialog(html, bind) {
  const d = document.createElement('dialog');
  d.innerHTML = html;
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  $$('[data-close]', d).forEach((b) => (b.onclick = () => d.close()));
  bind?.(d);
  d.showModal();
  return d;
}

function confirmDialog(text, yes = 'Ja') {
  return new Promise((resolve) => {
    let answer = false;
    const d = dialog(`<p>${esc(text)}</p><div class="actions"><button class="secondary" data-close>Avbryt</button><button data-yes>${esc(yes)}</button></div>`, (d) => {
      $('[data-yes]', d).onclick = () => { answer = true; d.close(); };
    });
    d.addEventListener('close', () => resolve(answer));
  });
}

// ---------- api ----------
// Writes wait for the sheet, which takes a second or two; a second tap meanwhile is
// ignored so the same thing is not saved twice.
const WRITES = new Set(['save', 'delete', 'setSetting', 'installReminders', 'subscribe', 'rotateToken']);
let writing = false;

let inFlight = 0;

function loading(delta) {
  inFlight = Math.max(0, inFlight + delta);
  $('#progress').hidden = inFlight === 0;
}

async function api(action, body = {}, timeoutMs = 60000) {
  loading(1);
  try {
    if (!WRITES.has(action)) return await request(action, body, timeoutMs);
    if (writing) throw new Error('Vänta, sparar fortfarande…');
    writing = true;
    document.body.classList.add('busy');
    const btn = document.activeElement?.closest?.('button, .btn');
    const label = btn ? btn.innerHTML : null;
    if (btn) btn.innerHTML = '<span class="spinner"></span> Sparar…';
    try {
      return await request(action, body, timeoutMs);
    } finally {
      writing = false;
      document.body.classList.remove('busy');
      if (btn && btn.isConnected && label !== null) btn.innerHTML = label;
    }
  } finally {
    loading(-1);
  }
}

async function request(action, body, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(apiUrl(), { method: 'POST', body: JSON.stringify({ action, token: token(), ...body }), signal: ctrl.signal });
    const data = await res.json();
    if (!data.ok) {
      const err = new Error(friendlyError(data.error || 'Okänt fel'));
      err.loggedOut = data.error === 'bad token';
      throw err;
    }
    return data;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(`Inget svar på ${timeoutMs / 1000} s. Försök igen.`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// Google's own permission errors (in English or Swedish) mean the sheet owner has not
// approved a scope yet; only they can fix it, in the Apps Script editor.
function friendlyError(msg) {
  if (msg === 'bad token') return 'Din inloggningslänk gäller inte längre. Be om en ny länk, eller klistra in den nya här.';
  if (/script\.scriptapp/.test(msg)) {
    return 'Google har inte godkänt att appen får skicka dagliga påminnelser. Ägaren av Google-arket behöver öppna Tillägg → Apps Script, köra funktionen installReminders och kryssa i alla behörigheter.';
  }
  if (/permission to call|behörighet att ringa|Authorization is required/i.test(msg)) {
    return 'Google har inte godkänt alla behörigheter för appen. Ägaren av Google-arket behöver öppna Tillägg → Apps Script, köra funktionen authorize och kryssa i alla behörigheter.';
  }
  return msg;
}

async function refresh(quiet = false) {
  const btn = $('#refresh');
  btn.innerHTML = '<span class="spinner"></span>';
  try {
    S = await api('state');
    render();
  } catch (err) {
    if (err.loggedOut) S = null;
    if (!quiet || err.loggedOut) toast(err.message, true);
    if (!S) renderLogin(err.message);
  } finally {
    btn.innerHTML = IC.refresh;
  }
}

async function mutate(action, body, done) {
  try {
    S = await api(action, body);
    render();
    if (done) toast(done);
    return true;
  } catch (err) {
    toast(err.message, true);
    if (err.loggedOut) {
      S = null;
      renderLogin(err.message);
    }
    return false;
  }
}

// ---------- routing ----------
const route = () => (location.hash.replace(/^#\/?/, '').split('?')[0] || '');

const TITLES = { '': 'Översikt', inkomster: 'Inkomster', ny: 'Nytt köp', historik: 'Historik', installningar: 'Inställningar', nyheter: 'Nyheter' };
const WEEKDAYS = ['Söndag', 'Måndag', 'Tisdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lördag'];

function setHeader(title, sub) {
  $('#title').textContent = title;
  $('#subtitle').textContent = sub || '';
  $('#subtitle').hidden = !sub;
}

function renderProfile() {
  const p = $('#profile');
  const me = S && S.people.find((x) => x.key === S.me);
  if (!me || !me.named) { p.hidden = true; return; }
  p.hidden = false;
  p.setAttribute('aria-current', route() === 'installningar' ? 'page' : 'false');
  p.innerHTML = `<span class="avatar ${personClass(me.key)}">${esc(me.name.slice(0, 1).toUpperCase())}</span><span>${esc(me.name)}</span><span class="gear">${IC.gear}</span>`;
}

function render() {
  if (!S) return;
  renderProfile();
  const meP = S.people.find((p) => p.key === S.me);
  if (!meP?.named || !meP?.swish) return renderWelcome();
  if (!meP.intro) return renderIntro();
  const r = route();
  const d = new Date(S.today + 'T12:00:00');
  setHeader(TITLES[r] ?? 'Översikt', r === '' ? `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}` : r === 'inkomster' && S.summary.percent !== null ? `${S.summary.percent} % går till potten` : '');
  $('#tabs').hidden = false;
  $$('#tabs a').forEach((a) => a.setAttribute('aria-current', a.dataset.tab === r ? 'page' : 'false'));
  const views = { '': overview, inkomster: incomes, ny: addExpense, historik: historyView, installningar: settings, nyheter: newsView };
  (views[r] || overview)();
}

window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });

// ---------- login ----------
function renderLogin(error) {
  $('#tabs').hidden = true;
  $('#profile').hidden = true;
  setHeader('Delad ekonomi');
  view.innerHTML = `
    <div class="card">
      <h2>Logga in</h2>
      <p class="muted">Öppna din personliga länk, eller klistra in länken eller koden här.${isStandalone() && isIOS ? ' Lade du nyss till appen på hemskärmen? Klistra in inloggningen du kopierade.' : ''}</p>
      ${error && token() ? `<p class="neg small">${esc(error)}</p>` : ''}
      <label for="tok">Länk eller kod</label>
      <input id="tok" autocomplete="off" value="${esc(token())}">
      <div class="actions"><button id="go">Logga in</button></div>
    </div>`;
  $('#go').onclick = () => {
    const v = $('#tok').value.trim();
    const m = v.match(/#token=([^&\s]+)/);
    store('token', m ? decodeURIComponent(m[1]) : v);
    saveSwConfig().catch(() => {});
    refresh();
  };
}

// ---------- first login ----------
// Name and Swish number are asked for before anything else; both go to the sheet's
// Inställningar tab so the other person's Swish link works straight away.
function normalizeSwish(v) {
  const d = String(v || '').replace(/[^\d+]/g, '');
  if (/^07\d{8}$/.test(d)) return d;
  if (/^(\+46|0046|46)7\d{8}$/.test(d)) return '0' + d.slice(d.length - 9);
  return null;
}

function renderWelcome() {
  $('#tabs').hidden = true;
  $('#profile').hidden = true;
  setHeader('Delad ekonomi');
  const me = S.people.find((p) => p.key === S.me);
  const needName = !me.named;
  view.innerHTML = `
    <div class="card">
      <h2>${needName ? 'Välkommen!' : 'En sak till'}</h2>
      <p>${needName ? 'Vad heter du, och vilket nummer har du Swish på?' : 'Vilket nummer har du Swish på?'} Det visas för er båda och sparas i ert gemensamma Google-ark, så att den andra kan swisha dig direkt från appen.</p>
      <form novalidate>
        ${needName ? `<label for="myName">Ditt namn</label>
        <input id="myName" name="name" autocomplete="given-name" required maxlength="40">` : ''}
        <label for="mySwish">Ditt Swish-nummer</label>
        <input id="mySwish" name="swish" type="tel" inputmode="tel" autocomplete="tel" required placeholder="070 123 45 67" value="${esc(me.swish)}">
        <p class="small neg" id="welcomeError" hidden></p>
        <div class="actions"><button>Fortsätt</button></div>
      </form>
    </div>`;
  (needName ? $('#myName') : $('#mySwish')).focus();
  $('form', view).onsubmit = async (ev) => {
    ev.preventDefault();
    const err = $('#welcomeError');
    const name = needName ? $('#myName').value.trim() : me.name;
    const swish = normalizeSwish($('#mySwish').value);
    err.hidden = true;
    if (!name) { err.textContent = 'Skriv ditt namn.'; err.hidden = false; return; }
    if (!swish) { err.textContent = 'Skriv ett svenskt mobilnummer, till exempel 070 123 45 67.'; err.hidden = false; return; }
    const btn = $('form button', view);
    btn.disabled = true;
    try {
      if (needName) S = await api('setSetting', { key: 'namn:' + S.me, value: name });
      S = await api('setSetting', { key: 'swish:' + S.me, value: swish });
      introStep = 0;
      render();
      toast(needName ? `Hej ${name}!` : 'Sparat');
    } catch (e) {
      btn.disabled = false;
      toast(e.message, true);
    }
  };
}

// ---------- intro ----------
// Shown once per person after name and Swish number (remembered in the sheet as
// intro:<key>): how it works, the percentage, your income, notifications.
let introStep = 0;
const INTRO_STEPS = ['how', 'percent', 'income', 'notify'];

function introCard(title, body, { next = 'Nästa', skip = true, nextId = 'introNext' } = {}) {
  const i = introStep;
  return `
    <div class="intro-dots" aria-label="Steg ${i + 2} av ${INTRO_STEPS.length + 1}">${[0, ...INTRO_STEPS].map((_, k) => `<span class="${k <= i + 1 ? 'on' : ''}"></span>`).join('')}</div>
    <div class="card">
      <h2>${title}</h2>
      ${body}
      <div class="actions">
        ${i > 0 ? '<button class="secondary" id="introBack">Tillbaka</button>' : ''}
        <button id="${nextId}">${next}</button>
      </div>
      ${skip ? '<div class="actions" style="margin-top:4px"><button class="link" id="introSkip">Hoppa över</button></div>' : ''}
    </div>`;
}

async function finishIntro() {
  await mutate('setSetting', { key: 'intro:' + S.me, value: '1' }, 'Klart! Välkommen in.');
  introStep = 0;
  location.hash = '#/';
}

function introGo(delta) {
  $('#toast').hidden = true;
  introStep += delta;
  if (introStep >= INTRO_STEPS.length) return finishIntro();
  introStep = Math.max(0, introStep);
  renderIntro();
  window.scrollTo(0, 0);
}

function renderIntro() {
  $('#tabs').hidden = true;
  $('#profile').hidden = true;
  setHeader('Kom igång');
  const step = INTRO_STEPS[introStep];
  const o = other();
  const s = S.summary;
  if (step === 'how') {
    view.innerHTML = introCard('Så funkar det', `
      <ol class="steps">
        <li>Ni sätter båda in <strong>samma procent av varje inkomst efter skatt</strong>, alltså det som kommer in på kontot, i en gemensam pott. Tjänar någon inget en månad sätter den inte in något den månaden.</li>
        <li>Det ni sätter in blir <strong>en gemensam pott som ni båda handlar från</strong>. Gemensamma köp betalar ni med era egna kort och lägger in här, så dras de från potten.</li>
        <li>Appen håller koll på hur mycket var och en har betalat. När skillnaden mellan er blir större än <strong>en gräns ni bestämmer tillsammans</strong> (nu ${kr(S.threshold)}, ändras under Inställningar) föreslår appen att <strong>den som ligger efter swishar</strong> mellanskillnaden.</li>
      </ol>`, { skip: false });
  } else if (step === 'percent') {
    const pct = s.percent;
    const pEntry = S.entries.filter((e) => e.type === 'procent' && !e.deleted).sort((a, b) => (a.month < b.month ? 1 : -1))[0];
    view.innerHTML = introCard('Hur många procent?', pct !== null
      ? `<p>${esc(nameOf(pEntry?.createdBy))} har satt <strong>${pct} %</strong> av varje inkomst från ${monthName(pEntry.month, true)}.</p>
         <p class="small muted">Har ni kommit överens om något annat kan du ändra det här eller senare under Inställningar.</p>
         <div class="actions"><button class="secondary" id="introChangePct">Ändra procentsats</button></div>`
      : `<p>Hur stor del av varje inkomst ska gå till potten? Ni har samma procent båda två. Prata ihop er först om ${esc(o?.named ? o.name : 'din partner')} inte redan har gjort det.</p>
         <div class="grid2">
           <div><label for="introPct">Procent</label><input id="introPct" inputmode="decimal" placeholder="t.ex. 30"></div>
           <div><label for="introPctMonth">Från månad</label><input id="introPctMonth" type="month" value="${s.month}"></div>
         </div>`,
      { next: pct !== null ? 'Det stämmer' : 'Spara och fortsätt' });
    $('#introChangePct')?.addEventListener('click', () => percentDialog(pEntry));
  } else if (step === 'income') {
    const rule = S.entries.find((e) => e.type === 'aterkommande' && !e.deleted && e.person === S.me);
    const thisMonth = S.entries.find((e) => e.type === 'inkomst' && !e.deleted && e.person === S.me && e.month === s.month);
    const has = rule || thisMonth;
    view.innerHTML = introCard('Din inkomst', has
      ? `<p>${rule ? `Du har en fast inkomst på <strong>${kr(rule.amount)}/mån</strong>.` : `Du har lagt in ${kr(thisMonth.amount ?? thisMonth.forecast)} för ${monthName(s.month)}.`}</p>
         <p class="small muted">Du kan ändra under Inkomster.</p>`
      : `<p>Får du samma lön varje månad, eller varierar den?</p>
         <div class="seg" role="group">
           <button type="button" data-kind="fast" aria-pressed="true">Samma varje månad</button>
           <button type="button" data-kind="ojamn" aria-pressed="false">Varierar</button>
         </div>
         <label for="introIncome" id="introIncomeLabel">Lön efter skatt per månad (kr)</label>
         <input id="introIncome" inputmode="decimal" placeholder="t.ex. 30 000">
         <p class="small muted" id="introIncomeHelp">Räknas som bekräftad varje månad efter löningsdagen, så du slipper påminnelser. En avvikande månad kan du ändra i efterhand.</p>`,
      { next: has ? 'Nästa' : 'Spara och fortsätt' });
    let kind = 'fast';
    $$('[data-kind]').forEach((b) => (b.onclick = () => {
      kind = b.dataset.kind;
      $$('[data-kind]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      $('#introIncomeLabel').textContent = kind === 'fast' ? 'Lön efter skatt per månad (kr)' : `Ungefär hur mycket får du i ${monthName(s.month)}, efter skatt? (kr)`;
      $('#introIncomeHelp').textContent = kind === 'fast'
        ? 'Räknas som bekräftad varje månad efter löningsdagen, så du slipper påminnelser. En avvikande månad kan du ändra i efterhand.'
        : 'Det här blir en prognos. När pengarna kommit lägger du in det riktiga beloppet under Inkomster. Appen påminner dig efter löningsdagen.';
    }));
    $('#introNext').onclick = async () => {
      if (has) return introGo(1);
      const amount = parseKr($('#introIncome').value);
      if (amount === null || Number.isNaN(amount)) return toast('Skriv ett belopp, eller hoppa över', true);
      const entry = kind === 'fast'
        ? { type: 'aterkommande', person: S.me, month: s.month, amount }
        : { type: 'inkomst', person: S.me, month: s.month, forecast: amount };
      try {
        S = await api('save', { entry });
        introGo(1);
      } catch (err) {
        toast(err.message, true);
      }
    };
  } else if (step === 'notify') {
    const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window;
    const canPushHere = pushSupported && (!isIOS || isStandalone());
    view.innerHTML = introCard('Notiser', `
      <p>Appen kan säga till när ${esc(o?.named ? o.name : 'din partner')} lägger in något, när det är dags att swisha och när en inkomst saknas.</p>
      ${isStandalone() ? '' : installGuide({ dismissible: false }).replace('class="card install"', 'class="install-inline"')}
      ${canPushHere
        ? `<div class="actions"><button class="secondary" id="introPush">${S.push ? 'Notiser är på ✓' : 'Slå på notiser'}</button></div>`
        : '<p class="small muted">Lägg först appen på hemskärmen enligt stegen ovan och öppna den därifrån. Slå sedan på notiser under Inställningar.</p>'}`,
      { next: 'Klar', skip: false });
    bindInstallGuide();
    $('#introPush')?.addEventListener('click', async () => { await enablePush(); renderIntro(); });
  }
  if (step !== 'income') {
    $('#introNext').onclick = async () => {
      if (step === 'percent' && s.percent === null) {
        const pct = Number(String($('#introPct').value).replace(',', '.'));
        const month = $('#introPctMonth').value;
        if (!$('#introPct').value.trim() || !(pct >= 0 && pct <= 100)) return toast('Skriv en procentsats mellan 0 och 100, eller hoppa över', true);
        try {
          S = await api('save', { entry: { type: 'procent', month, amount: Math.round(pct * 100) } });
        } catch (err) {
          return toast(err.message, true);
        }
      }
      introGo(1);
    };
  }
  $('#introBack')?.addEventListener('click', () => introGo(-1));
  $('#introSkip')?.addEventListener('click', () => introGo(1));
}

// ---------- install guide ----------
// The home-screen app on iPhone does not share storage with Safari, so the person
// copies their login link before installing and pastes it on first start.
function loginLink() {
  return `${location.origin}${location.pathname}#token=${encodeURIComponent(token())}`;
}

function installGuide({ dismissible }) {
  if (isStandalone()) return '';
  if (dismissible && load('installHidden') === '1') return '';
  let body;
  if (isIOS) {
    body = `
      ${isIOSSafari ? '' : '<p><strong>Öppna sidan i Safari först.</strong> Kopiera länken nedan och klistra in den i Safari.</p>'}
      <ol class="steps">
        <li><strong>Kopiera din inloggning</strong> med knappen nedan. Appen på hemskärmen loggar inte in av sig själv första gången.</li>
        <li>Tryck på <strong>Dela</strong> <span class="kbd">⬆︎</span> längst ner i Safari.</li>
        <li>Välj <strong>Lägg till på hemskärmen</strong> och tryck <strong>Lägg till</strong>.</li>
        <li>Öppna <strong>Ekonomi</strong> från hemskärmen och klistra in det du kopierade.</li>
        <li>Slå på notiser under Inställningar. Det fungerar bara i appen på hemskärmen (iOS 16.4 eller senare).</li>
      </ol>
      <div class="actions"><button class="secondary" data-copy>Kopiera inloggning</button></div>`;
  } else if (isAndroid || installPrompt) {
    body = `
      ${installPrompt ? '<div class="actions"><button data-install>Installera appen</button></div>' : `
      <ol class="steps">
        <li>Tryck på menyn <strong>⋮</strong> uppe till höger i Chrome.</li>
        <li>Välj <strong>Installera app</strong> (eller <strong>Lägg till på startskärmen</strong>).</li>
        <li>Öppna <strong>Ekonomi</strong> från startskärmen.</li>
      </ol>`}
      <p class="small muted">Du förblir inloggad i den installerade appen.</p>`;
  } else {
    body = `<p class="small">Öppna din länk på telefonen för att installera appen där.</p>
      <div class="actions"><button class="secondary" data-copy>Kopiera inloggningslänk</button></div>`;
  }
  return `
    <div class="card install">
      <h2>Lägg appen på hemskärmen</h2>
      <p class="small muted">Då öppnas den som en vanlig app och kan skicka notiser.</p>
      ${body}
      ${dismissible ? '<div class="actions"><button class="link" data-hide-install>Visa inte igen</button></div>' : ''}
    </div>`;
}

function bindInstallGuide() {
  $$('[data-copy]').forEach((b) => (b.onclick = async () => {
    try {
      await navigator.clipboard.writeText(loginLink());
      toast('Inloggningen är kopierad');
    } catch {
      dialog(`<h2>Kopiera inloggningen</h2><p class="small muted">Markera och kopiera texten.</p><textarea rows="4" readonly>${esc(loginLink())}</textarea><div class="actions"><button data-close>Klar</button></div>`, (d) => $('textarea', d).select());
    }
  }));
  $$('[data-install]').forEach((b) => (b.onclick = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null;
    render();
  }));
  $$('[data-hide-install]').forEach((b) => (b.onclick = () => { store('installHidden', '1'); render(); }));
}

// ---------- overview ----------
const EMPTY_POT = () => ({ pot: { in: 0, spent: 0, left: 0 }, persons: S.people.map((p) => ({ key: p.key, potHeld: 0, potShare: 0, balance: 0 })) });

// i = number of timeline steps included; all of them is the pot as it is now.
function potBody(i) {
  const steps = S.summary.timeline || [];
  const now = i >= steps.length;
  const at = now ? S.summary : i ? steps[i - 1] : EMPTY_POT();
  const block = (label, key) => {
    const parts = at.persons.map((p) => Math.max(0, p[key]));
    const sum = parts.reduce((a, b) => a + b, 0);
    return `
      <div class="pot-part" data-part="${key}">
        <span class="label">${label}</span>
        <div class="split${sum ? '' : ' empty'}">${parts.map((v) => `<span style="flex:${sum ? v : 1}"></span>`).join('')}</div>
        <div class="held">${at.persons.map((p) => `<div><span class="who"><i class="dot ${personClass(p.key)}"></i>${esc(nameOf(p.key))}</span><strong>${kr(p[key])}</strong></div>`).join('')}</div>
      </div>`;
  };
  return `
    <div class="pot-head"><span class="label">${now ? 'Kvar i potten' : i ? `I potten ${dateLabel(at.date)}` : 'Innan ni började'}</span>${now ? `<span class="chip">${S.summary.percent ?? '?'} % av inkomst</span>` : '<button class="chip" id="potToNow">Tillbaka till nu</button>'}</div>
    <div class="big">${kr(at.pot.left)}</div>
    ${block('Har på kontot', 'potHeld')}
    ${block('Äger av potten', 'potShare')}
    <div class="row" style="margin-top:10px"><span class="label">Insatt</span><span class="value">${kr(at.pot.in)}</span></div>
    <div class="row"><span class="label">Använt</span><span class="value">${kr(at.pot.spent)}</span></div>`;
}

function potStep(i) {
  const steps = S.summary.timeline;
  if (i >= steps.length) return '<p class="small muted">Dra bakåt för att se hur potten har ändrats.</p>';
  if (!i) return '<p class="small muted">Dra framåt för att se vad som hände.</p>';
  const st = steps[i - 1];
  const e = S.entries.find((x) => x.id === st.id);
  return `<button class="step" data-step="${st.id}" data-month="${st.month}"><span>${esc(stepTitle(e, st))}</span><strong>${st.amount ? kr(st.amount, { sign: true }) : kr(e.amount)}</strong>${IC.chevron}</button>`;
}

const stepTitle = (e, st) => (e.type === 'aterkommande' ? `Fast inkomst ${monthName(st.month)}` : entryTitle(e));

function bindPot() {
  const range = $('#potRange');
  if (!range) return;
  const go = (i) => {
    range.value = i;
    const at = Number(range.value);
    $('#potNow').innerHTML = potBody(at);
    $('#potStep').innerHTML = potStep(at);
    $('#potBack').disabled = at === 0;
    $('#potForward').disabled = at === Number(range.max);
    $('#potToNow')?.addEventListener('click', () => go(range.max));
    $('[data-step]')?.addEventListener('click', (ev) => openEntry(Number(ev.currentTarget.dataset.step), ev.currentTarget.dataset.month));
  };
  range.oninput = () => go(range.value);
  $('#potBack').onclick = () => go(Number(range.value) - 1);
  $('#potForward').onclick = () => go(Number(range.value) + 1);
  $('#potForward').disabled = true;
}

function entryEffect(e, month) {
  const steps = S.summary.timeline || [];
  const i = steps.findLastIndex((st) => st.id === e.id && (!month || st.month === month));
  if (e.deleted || i < 0) return '';
  const after = steps[i];
  const before = i ? steps[i - 1] : EMPTY_POT();
  const num = (v, opts) => kr(v, opts).replace(/ kr$/, '');
  const line = (label, b, a) => `<tr><td>${label}</td><td>${num(b)}</td><td>${num(a)}</td><td class="${a > b ? 'pos' : a < b ? 'neg' : 'muted'}">${num(a - b, { sign: true })}</td></tr>`;
  const people = (key) => after.persons.map((p, n) => line(`<i class="dot ${personClass(p.key)}"></i>${esc(nameOf(p.key))}`, before.persons[n][key], p[key])).join('');
  const behind = after.persons.find((p) => p.balance < 0);
  return `
    <h3>Så påverkades potten${e.type === 'aterkommande' ? ` i ${monthName(after.month)}` : ''}</h3>
    <table class="effect">
      <tr><th>kr</th><th>Före</th><th>Efter</th><th>Ändring</th></tr>
      ${line('Kvar i potten', before.pot.left, after.pot.left)}
      <tr><th colspan="4">Har på kontot</th></tr>${people('potHeld')}
      <tr><th colspan="4">Äger av potten</th></tr>${people('potShare')}
    </table>
    <p class="small muted">${behind ? `Efteråt låg ${esc(nameOf(behind.key))} ${kr(-behind.balance)} efter.` : 'Efteråt låg ni jämnt.'} Allt räknas i datumordning.</p>`;
}

function overview() {
  const s = S.summary;
  const set = s.settlement;
  let settle;
  if (set && set.amount >= S.threshold) {
    const toP = S.people.find((p) => p.key === set.to);
    if (set.from === S.me) {
      settle = `
        <div class="card hero">
          <span class="label">Du ska swisha ${esc(toP.name)}</span>
          <span class="big">${kr(set.amount)}</span>
          <span class="label">så går ni jämnt ut</span>
          <div class="actions">
            ${toP.swish ? `<a class="btn" href="${swishLink(toP.swish, set.amount)}">${IC.swish} Öppna Swish</a>` : ''}
            <button class="secondary" id="paid">Jag har swishat</button>
          </div>
          ${toP.swish ? '' : `<p class="small">Lägg in ${esc(toP.name)}s Swish-nummer under Inställningar för en direktlänk.</p>`}
        </div>`;
    } else {
      settle = `
        <div class="card hero">
          <span class="label">${esc(nameOf(set.from))} ska swisha dig</span>
          <span class="big">${kr(set.amount)}</span>
          <span class="label">så går ni jämnt ut</span>
          <div class="actions"><button class="secondary" id="received">Jag har fått pengarna</button></div>
        </div>`;
    }
  } else {
    settle = '';
  }

  const steps = s.timeline || [];
  const pot = `
    <div class="card" id="pot">
      <div id="potNow">${potBody(steps.length)}</div>
      ${steps.length ? `<div class="scrub">
        <div class="scrub-bar">
          <button class="link back" id="potBack" aria-label="Föregående händelse">${IC.chevron}</button>
          <input type="range" id="potRange" min="0" max="${steps.length}" step="1" value="${steps.length}" aria-label="Potten över tid">
          <button class="link" id="potForward" aria-label="Nästa händelse">${IC.chevron}</button>
        </div>
        <div id="potStep">${potStep(steps.length)}</div>
      </div>` : ''}
    </div>`;

  const alertLink = (href, title, sub, icon = 'calendar') => `
    <a class="alert" href="${href}"><span class="ic">${IC[icon]}</span><span class="txt"><strong>${title}</strong>${sub ? `<span>${sub}</span>` : ''}</span>${IC.chevron}</a>`;
  const alerts = [];
  const mine = s.missing.filter((m) => m.person === S.me);
  if (s.percent === null) alerts.push(alertLink('#/installningar', 'Ingen procentsats är satt', 'Lägg in hur många procent av inkomsten som går till potten', 'percent'));
  const confirmMine = mine.filter((m) => m.kind === 'bekräfta');
  if (confirmMine.length) alerts.push(alertLink('#/inkomster', `Lägg in din inkomst för ${confirmMine.map((m) => monthName(m.month)).join(', ')}`, 'Även om den var 0 kr'));
  const theirs = s.missing.filter((m) => m.person !== S.me && m.kind === 'bekräfta');
  if (theirs.length) alerts.push(`<div class="card warn small">${esc(nameOf(theirs[0].person))} har inte bekräftat ${theirs.map((m) => monthName(m.month)).join(', ')}.</div>`);
  if (s.gaps.length) alerts.push(`<div class="card warn small"><strong>Poster saknas i arket:</strong> #${s.gaps.join(', #')}. Någon kan ha tagit bort rader direkt i Google Sheets.</div>`);
  s.problems
    .filter((p) => !(p.kind === 'procent' && s.percent === null))
    .forEach((p) => alerts.push(`<div class="card warn small">${p.kind === 'procent' ? `Ingen procentsats gäller för ${monthName(p.month)}. <a href="#/installningar">Lägg in en</a>` : esc(p.text)}</div>`));

  const people = `
    <div class="card">
      <h2>Per person</h2>
      <table class="months">
        <tr><th></th>${s.persons.map((p) => `<th><i class="dot ${personClass(p.key)}"></i>${esc(nameOf(p.key))}</th>`).join('')}</tr>
        ${[
          ['Inkomster', 'income'],
          ['Till potten', 'owed'],
          ['Har betalat', 'paid'],
          ['Andel av köpen', 'share'],
        ].map(([label, k]) => `<tr><td class="muted small">${label}</td>${s.persons.map((p) => `<td>${kr(p[k])}</td>`).join('')}</tr>`).join('')}
        <tr><td class="muted small">Swish netto</td>${s.persons.map((p) => `<td>${kr(p.swishOut - p.swishIn, { sign: true })}</td>`).join('')}</tr>
        <tr><td class="muted small">Har på kontot</td>${s.persons.map((p) => `<td>${kr(p.potHeld)}</td>`).join('')}</tr>
        <tr><td class="muted small">Äger av potten</td>${s.persons.map((p) => `<td>${kr(p.potShare)}</td>`).join('')}</tr>
        <tr class="even-out"><td><strong>Jämna ut</strong></td>${s.persons.map((p) => `<td>${p.balance ? `<small>${p.balance < 0 ? 'Ska swisha' : 'Ska få'}</small><strong class="${p.balance < 0 ? 'neg' : 'pos'}">${kr(Math.abs(p.balance))}</strong>` : '<strong>Jämnt</strong>'}</td>`).join('')}</tr>
      </table>
      <p class="small muted">Köpen delas i proportion till vad var och en satt in i potten, så att ni betalar lika stor andel av era inkomster. "Har på kontot" är hur mycket av potten som ligger hos var och en. "Äger av potten" är hur mycket som är ens eget. Den som har mer på kontot än den äger ska swisha skillnaden till den andra.</p>
    </div>`;

  const forecast = s.forecast.length
    ? `<div class="card"><h2>Väntat till potten</h2>${s.forecast.map((f) => `<div class="row"><span class="label">${Month(f.month)}</span><span class="value">${kr(f.amount)}</span></div>`).join('')}<p class="small muted">Enligt inkomstprognoserna.</p></div>`
    : '';

  const recent = S.entries.filter((e) => !e.deleted && e.type !== 'procent').sort((a, b) => b.id - a.id).slice(0, 5);

  view.innerHTML = `
    ${pot}
    ${settle}
    ${alerts.join('')}
    ${newsCard()}
    <div class="section-head"><h2>Senaste</h2><a href="#/historik">Visa allt</a></div>
    ${recent.length ? `<div class="card list"><ul class="list-ul">${recent.map(entryRow).join('')}</ul></div>` : '<div class="card"><p class="empty">Inget inlagt än. Tryck ＋ för att lägga till ett köp.</p></div>'}
    ${forecast}
    ${people}
    ${set && set.amount < S.threshold ? `<p class="small muted" style="margin:0 6px">${esc(nameOf(set.from))} ligger ${kr(set.amount)} efter. Swish föreslås från ${kr(S.threshold)}.</p>` : ''}
    ${installGuide({ dismissible: true })}`;

  bindPot();
  bindEntryRows();
  bindInstallGuide();
  $('#paid')?.addEventListener('click', () => recordSwish(S.me, set.to, set.amount));
  $('#received')?.addEventListener('click', () => recordSwish(set.from, S.me, set.amount));
}

function swishLink(number, ore) {
  const data = { version: 1, payee: { value: number }, amount: { value: ore / 100 }, message: { value: 'Delad ekonomi', editable: true } };
  return 'swish://payment?data=' + encodeURIComponent(JSON.stringify(data));
}

async function recordSwish(from, to, amount) {
  const ok = await confirmDialog(`Registrera att ${from === S.me ? 'du' : nameOf(from)} swishat ${kr(amount)} till ${to === S.me ? 'dig' : nameOf(to)}?`, 'Registrera');
  if (ok) mutate('save', { entry: { type: 'swish', from, to, amount, date: S.today } }, 'Swish registrerad');
}

// ---------- entries ----------
function entryTitle(e) {
  switch (e.type) {
    case 'utlagg': return e.store || e.note || 'Utlägg';
    case 'aterbetalning': return `Tillbaka${e.store ? ` från ${e.store}` : ''}`;
    case 'inkomst': return `Inkomst ${monthName(e.month)}`;
    case 'aterkommande': return 'Fast inkomst';
    case 'swish': return `Swish ${nameOf(e.from)} → ${nameOf(e.to)}`;
    case 'procent': return `Procentsats från ${monthName(e.month, true)}`;
  }
  return e.type;
}

function entrySub(e) {
  const who = e.type === 'swish' || e.type === 'procent' ? nameOf(e.createdBy) : nameOf(e.person);
  const when = e.type === 'inkomst' || e.type === 'procent' || e.type === 'aterkommande' ? '' : dateLabel(e.date);
  const status = e.type === 'inkomst' ? (e.amount !== null ? 'bekräftad' : 'prognos') : e.type === 'aterkommande' ? `${monthName(e.month)} – ${e.endMonth ? monthName(e.endMonth) : 'tills vidare'}` : '';
  return [`#${e.id}`, who, when, status, e.deleted ? 'borttagen' : ''].filter(Boolean).join(' · ');
}

function entryAmount(e) {
  if (e.type === 'procent') return `${e.amount / 100} %`;
  if (e.type === 'inkomst') return (e.amount ? '+' : '') + kr(e.amount ?? e.forecast);
  if (e.type === 'aterkommande') return kr(e.amount) + '/mån';
  if (e.type === 'aterbetalning') return '+' + kr(e.amount);
  return kr(e.amount);
}

const entryRow = (e) => `
  <li class="entry${e.deleted ? ' deleted' : ''}" data-id="${e.id}">
    ${iconFor(e)}
    <span class="main"><span class="t">${esc(entryTitle(e))}</span><span class="s">${esc(entrySub(e))}</span></span>
    <span class="amount${(e.type === 'inkomst' && e.amount) || e.type === 'aterbetalning' ? ' in' : ''}">${entryAmount(e)}</span>
  </li>`;

function bindEntryRows() {
  $$('.entry[data-id]').forEach((li) => (li.onclick = () => openEntry(Number(li.dataset.id))));
}

function openEntry(id, month) {
  const e = S.entries.find((x) => x.id === id);
  if (!e) return;
  const items = Array.isArray(e.items) && e.items.length
    ? `<h3>Varor från kvittot</h3><div class="items">${e.items.map((it) => `<div class="item${it.shared === false ? ' off' : ''}"><span class="name">${esc(it.name)}${it.percent ? `<small>${partText(it)}</small>` : ''}</span><span class="amount">${kr(it.price)}</span></div>`).join('')}</div>`
    : '';
  const rows = [
    ['Typ', TYPE_NAME[e.type]],
    e.type === 'utlagg' ? ['Betalare', nameOf(e.person)] : null,
    e.type === 'aterbetalning' ? ['Fick pengarna', nameOf(e.person)] : null,
    e.type === 'inkomst' || e.type === 'aterkommande' ? ['Person', nameOf(e.person)] : null,
    e.type === 'aterkommande' ? ['Period', `${monthName(e.month, true)} – ${e.endMonth ? monthName(e.endMonth, true) : 'tills vidare'}`] : null,
    e.type === 'inkomst' ? ['Prognos', kr(e.forecast)] : null,
    e.type === 'inkomst' ? ['Faktisk', e.amount === null ? 'ej bekräftad' : kr(e.amount)] : null,
    e.type !== 'inkomst' ? ['Belopp', entryAmount(e)] : null,
    e.date ? ['Datum', e.date] : null,
    e.note ? ['Beskrivning', e.note] : null,
    ['Skapad', `${nameOf(e.createdBy)} ${dateLabel(e.createdAt)}`],
    e.changedAt ? ['Ändrad', `${nameOf(e.changedBy)} ${dateLabel(e.changedAt)}`] : null,
  ].filter(Boolean);
  dialog(`
    <div style="display:flex;align-items:center;gap:12px">${iconFor(e)}<h2 style="margin:0">${esc(entryTitle(e))}</h2></div>
    <p class="muted small">#${e.id}${e.deleted ? ' · borttagen' : ''}</p>
    ${rows.map(([k, v]) => `<div class="row"><span class="label">${k}</span><span class="value">${esc(v)}</span></div>`).join('')}
    ${entryEffect(e, month)}
    ${items}
    ${!e.deleted && (e.receipt || (Array.isArray(e.items) && e.items.length)) ? `<div class="actions">
      ${e.receipt ? `<button class="secondary" data-photo>${IC.image} Visa kvittot</button>` : ''}
      ${Array.isArray(e.items) && e.items.length ? `<button class="secondary" data-items>${IC.pencil} Ändra varor</button>` : ''}
    </div>` : ''}
    <div class="actions">
      ${e.deleted ? '' : '<button class="danger" data-del>Ta bort</button><button class="secondary" data-edit>Ändra</button>'}
      <button data-close>Stäng</button>
    </div>`, (d) => {
    $('[data-photo]', d)?.addEventListener('click', () => showReceiptPhoto(e.receipt));
    $('[data-items]', d)?.addEventListener('click', () => { d.close(); editItemsDialog(e); });
    $('[data-del]', d)?.addEventListener('click', async () => {
      d.close();
      if (await confirmDialog(`Ta bort #${e.id}? Posten finns kvar i historiken men räknas inte längre.`, 'Ta bort')) {
        mutate('delete', { id: e.id }, `#${e.id} borttagen`);
      }
    });
    $('[data-edit]', d)?.addEventListener('click', () => {
      d.close();
      if (e.type === 'inkomst') incomeDialog(e.person, e.month);
      else if (e.type === 'aterkommande') fixedDialog(e);
      else if (e.type === 'procent') percentDialog(e);
      else entryForm(e);
    });
  });
}

function personOptions(selected) {
  return S.people.map((p) => `<option value="${esc(p.key)}"${p.key === selected ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
}

function entryForm(e) {
  const isSwish = e.type === 'swish';
  dialog(`
    <h2>Ändra ${TYPE_NAME[e.type].toLowerCase()} #${e.id}</h2>
    <form>
      ${isSwish
        ? `<div class="grid2"><div><label>Från</label><select name="from">${personOptions(e.from)}</select></div><div><label>Till</label><select name="to">${personOptions(e.to)}</select></div></div>`
        : `<label>${e.type === 'aterbetalning' ? 'Vem fick pengarna' : 'Betalare'}</label><select name="person">${personOptions(e.person)}</select>
           <label>${e.type === 'aterbetalning' ? 'Från vem / vad' : 'Butik / vad'}</label><input name="store" value="${esc(e.store)}">`}
      <div class="grid2">
        <div><label>Belopp (kr)</label><input name="amount" inputmode="decimal" value="${krInput(e.amount)}" required></div>
        <div><label>Datum</label><input name="date" type="date" value="${esc(e.date)}" required></div>
      </div>
      ${isSwish ? '' : `<label>Beskrivning</label><input name="note" value="${esc(e.note)}">`}
      <div class="actions"><button type="button" class="secondary" data-close>Avbryt</button><button>Spara</button></div>
    </form>`, (d) => {
    $('form', d).onsubmit = async (ev) => {
      ev.preventDefault();
      const f = Object.fromEntries(new FormData(ev.target));
      const amount = parseKr(f.amount);
      if (!amount) return toast('Ange ett belopp', true);
      const entry = { ...e, ...f, amount };
      if (await mutate('save', { entry }, `#${e.id} sparad`)) d.close();
    };
  });
}

// ---------- incomes ----------
function incomes() {
  const s = S.summary;
  const incomeEntries = S.entries.filter((e) => e.type === 'inkomst' && !e.deleted);
  const months = incomeEntries.map((e) => e.month).sort();
  const first = months[0] && months[0] < addMonths(s.month, -3) ? months[0] : addMonths(s.month, -3);
  const last = addMonths(s.month, 3);
  const list = [];
  for (let m = last; m >= first; m = addMonths(m, -1)) list.push(m);
  const find = (p, m) => incomeEntries.find((e) => e.person === p && e.month === m);
  const fixedAt = (p, m) => s.fixed.find((f) => f.person === p && f.month === m);
  const due = new Set(s.missing.map((x) => `${x.person}|${x.month}`));
  const rules = S.entries.filter((e) => e.type === 'aterkommande' && !e.deleted).sort((a, b) => (a.month < b.month ? 1 : -1));

  view.innerHTML = `
    <div class="card">
      <h2>Fast inkomst</h2>
      ${rules.length ? `<ul class="list-ul">${rules.map(entryRow).join('')}</ul>` : '<p class="muted small">För lön som är densamma varje månad. Varje månad räknas som bekräftad automatiskt efter löningsdagen, och en enskild månad kan skrivas över om beloppet blev annorlunda.</p>'}
      <div class="actions"><button class="secondary" id="newFixed">${IC.plus} Lägg till fast inkomst</button></div>
    </div>
    <div class="section-head"><h2>Per månad</h2></div>
    <div class="card" style="padding:12px 10px">
      <p class="muted small" style="margin:0 6px 10px">Lägg in din inkomst när pengarna har kommit. Appen påminner först efter löningsdagen (den ${S.summary.payday}:e). Vill du planera kan du lägga in en prognos i förväg, men det behövs inte. Skriv alltid beloppet efter skatt.</p>
      <table class="months">
        <tr><th></th>${S.people.map((p) => `<th><i class="dot ${personClass(p.key)}"></i>${esc(p.name)}</th>`).join('')}</tr>
        ${list.map((m) => `<tr><td class="m${m === s.month ? ' now' : ''}">${Month(m)}${m === s.month ? '<small>nu</small>' : ''}</td>${S.people.map((p) => {
          const e = find(p.key, m);
          const f = e?.amount != null ? null : fixedAt(p.key, m);
          const cls = e?.amount != null || f?.confirmed ? 'confirmed' : e?.forecast != null ? 'forecast' : f ? 'fixed' : 'missing';
          const isDue = due.has(`${p.key}|${m}`);
          const label = e?.amount != null ? kr(e.amount) : f?.confirmed ? kr(f.amount) : e?.forecast != null ? kr(e.forecast) : f ? kr(f.amount) : isDue ? 'Saknas' : 'Lägg in';
          const k = e?.amount != null ? 'bekräftad ✓' : f?.confirmed ? 'fast ✓' : e?.forecast != null ? 'prognos' : f ? 'fast' : isDue ? '' : '';
          return `<td><button class="cell ${cls}${isDue ? ' due' : ''}" data-p="${esc(p.key)}" data-m="${m}">${k ? `<span class="k">${k}</span>` : ''}${label}</button></td>`;
        }).join('')}</tr>`).join('')}
      </table>
      <div class="actions" style="margin:12px 6px 4px"><button class="secondary" id="older">Visa äldre månader</button></div>
    </div>`;
  $$('.cell').forEach((b) => (b.onclick = () => incomeDialog(b.dataset.p, b.dataset.m)));
  $('#newFixed').onclick = () => fixedDialog(null);
  bindEntryRows();
  $('#older').onclick = () => {
    const m = prompt('Från vilken månad? (ÅÅÅÅ-MM)', addMonths(first, -6));
    if (/^\d{4}-\d{2}$/.test(m || '')) incomeDialog(S.me, m);
  };
}

function incomeDialog(person, month) {
  const e = S.entries.find((x) => x.type === 'inkomst' && !x.deleted && x.person === person && x.month === month);
  const rule = S.entries.find((r) => r.type === 'aterkommande' && !r.deleted && r.person === person && r.month <= month && (!r.endMonth || r.endMonth >= month));
  const pct = S.summary.percent;
  dialog(`
    <h2>${Month(month)}</h2>
    <p class="muted small">Inkomst för ${esc(nameOf(person))}${e ? ` · #${e.id}` : ''}</p>
    ${rule ? `<p class="small card warn" style="margin:8px 0">Fast inkomst ${kr(rule.amount)} gäller den här månaden${month <= (S.summary.lastDue || S.summary.month) ? ' och räknas som bekräftad' : ' och räknas som bekräftad efter löningsdagen'}. Fyll bara i faktisk inkomst om beloppet blev annorlunda.</p>` : ''}
    <form>
      <label>Prognos efter skatt (kr)</label>
      <input name="forecast" inputmode="decimal" value="${krInput(e?.forecast)}" placeholder="Vad du tror att du får">
      <label>Faktisk inkomst efter skatt (kr)</label>
      <input name="amount" inputmode="decimal" value="${krInput(e?.amount)}" placeholder="Fyll i när pengarna kommit, även 0">
      <p class="small muted" id="topot"></p>
      <div class="actions">
        ${e ? '<button type="button" class="danger" data-del>Ta bort</button>' : ''}
        <button type="button" class="secondary" data-close>Avbryt</button><button>Spara</button>
      </div>
    </form>`, (d) => {
    const form = $('form', d);
    const update = () => {
      const a = parseKr(form.amount.value);
      const f = parseKr(form.forecast.value);
      const base = a ?? f;
      $('#topot', d).textContent = pct !== null && base !== null && !Number.isNaN(base) ? `${pct} % till potten: ${kr(Math.round((base * pct) / 100))}${a === null ? ' (när den bekräftats)' : ''}` : '';
    };
    form.oninput = update;
    update();
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      const amount = parseKr(form.amount.value);
      const forecast = parseKr(form.forecast.value);
      if (Number.isNaN(amount) || Number.isNaN(forecast)) return toast('Ogiltigt belopp', true);
      if (amount === null && forecast === null) return toast('Fyll i prognos eller faktisk inkomst', true);
      if (await mutate('save', { entry: { type: 'inkomst', person, month, amount, forecast } }, amount !== null ? 'Inkomst bekräftad' : 'Prognos sparad')) d.close();
    };
    $('[data-del]', d)?.addEventListener('click', async () => {
      d.close();
      if (await confirmDialog(`Ta bort inkomsten för ${monthName(month)}?`, 'Ta bort')) mutate('delete', { id: e.id }, 'Borttagen');
    });
  });
}

function fixedDialog(e) {
  dialog(`
    <h2>${e ? 'Ändra fast inkomst' : 'Fast inkomst'}</h2>
    <form>
      <label>Person</label><select name="person">${personOptions(e?.person || S.me)}</select>
      <label>Lön efter skatt per månad (kr)</label><input name="amount" inputmode="decimal" required value="${krInput(e?.amount)}">
      <p class="small muted">Det som kommer in på kontot. Fakturerar du själv: dra av en uppskattad skatt.</p>
      <div class="grid2">
        <div><label>Från månad</label><input name="month" type="month" required value="${e?.month || S.summary.month}"></div>
        <div><label>Till och med</label><input name="endMonth" type="month" value="${e?.endMonth || ''}"></div>
      </div>
      <p class="small muted">Lämna "Till och med" tom om den gäller tills vidare. Byter du jobb: sätt en slutmånad här och lägg till en ny fast inkomst.</p>
      <div class="actions">
        ${e ? '<button type="button" class="danger" data-del>Ta bort</button>' : ''}
        <button type="button" class="secondary" data-close>Avbryt</button><button>Spara</button>
      </div>
    </form>`, (d) => {
    $('form', d).onsubmit = async (ev) => {
      ev.preventDefault();
      const f = Object.fromEntries(new FormData(ev.target));
      const amount = parseKr(f.amount);
      if (amount === null || Number.isNaN(amount)) return toast('Ange ett belopp', true);
      const entry = { ...(e || {}), type: 'aterkommande', person: f.person, month: f.month, endMonth: f.endMonth, amount };
      if (await mutate('save', { entry }, 'Fast inkomst sparad')) d.close();
    };
    $('[data-del]', d)?.addEventListener('click', async () => {
      d.close();
      const msg = 'Ta bort den fasta inkomsten? Månaderna den täckte räknas då som saknade, om du inte lagt in dem själv. Vill du bara sluta från en viss månad: sätt "Till och med" i stället.';
      if (await confirmDialog(msg, 'Ta bort')) mutate('delete', { id: e.id }, 'Borttagen');
    });
  });
}

// ---------- receipt items and photo ----------
// One editor for receipt items, used right after scanning and when editing a saved
// receipt: toggle shared/private, set how much the pot pays, edit name and price, add
// or remove items.
const itemsTotal = (items) => items.reduce((s, i) => s + i.price, 0);
const itemsShared = (items) => items.reduce((s, i) => s + potPart(i), 0);
const partText = (it) => `${String(it.percent).replace('.', ',')} % från potten: ${kr(potPart(it))}`;
const savedItem = (i) => ({ name: i.name, price: i.price, shared: i.shared, ...(i.shared && i.percent ? { percent: i.percent } : {}) });
const splitNote = (items) => (items.some((i) => potPart(i) !== i.price) ? `Kvitto ${kr(itemsTotal(items))}, varav gemensamt ${kr(itemsShared(items))}` : '');

function itemsEditorHTML(items) {
  return `
    <div class="items">${items.map((it, i) => `
      <div class="item${it.shared ? '' : ' off'}">
        <input type="checkbox" data-i="${i}" aria-label="Gemensamt: ${esc(it.name)}"${it.shared ? ' checked' : ''}>
        <span class="name">${esc(it.name || 'Namnlös vara')}${!it.shared ? '<small style="color:var(--faint)">Privat</small>' : it.percent || it.discount || it.pant || it.uncertain ? `<small${it.uncertain ? ' class="warn"' : ''}>${[it.percent ? partText(it) : '', it.discount ? `Rabatt −${kr(it.discount)}` : '', it.pant ? `inkl. pant ${kr(it.pant)}` : '', it.uncertain ? 'Osäker, kontrollera beloppet' : ''].filter(Boolean).join(' · ')}</small>` : ''}</span>
        <span class="amount">${kr(it.price)}</span>
        <button class="item-edit" data-edit="${i}" aria-label="Ändra ${esc(it.name)}">${IC.pencil}</button>
      </div>`).join('')}
    </div>
    <button class="link add-item" data-add-item>${IC.plus} Lägg till vara</button>`;
}

function bindItemsEditor(root, items, rerender) {
  $$('input[data-i]', root).forEach((c) => (c.onchange = () => { items[c.dataset.i].shared = c.checked; rerender(); }));
  $$('[data-edit]', root).forEach((b) => (b.onclick = () => itemDialog(items, Number(b.dataset.edit), rerender)));
  $('[data-add-item]', root).onclick = () => itemDialog(items, -1, rerender);
}

function itemDialog(items, index, rerender) {
  const it = index >= 0 ? items[index] : { name: '', price: 0, shared: true };
  dialog(`
    <h2>${index >= 0 ? 'Ändra vara' : 'Lägg till vara'}</h2>
    <form>
      <label>Namn</label><input name="name" required value="${esc(it.name)}">
      <label>Pris (kr)</label><input name="price" inputmode="decimal" required value="${krInput(it.price)}" placeholder="0">
      <label style="display:flex;align-items:center;gap:10px;color:var(--ink);font-size:15px"><input type="checkbox" name="shared"${it.shared ? ' checked' : ''}> Gemensam vara</label>
      <div data-part-row>
        <label for="itemPercent">Hur mycket betalar potten? (%)</label>
        <input id="itemPercent" name="percent" inputmode="decimal" value="${String(it.percent ?? 100).replace('.', ',')}">
        <div class="part-chips">${[10, 25, 50, 75, 100].map((p) => `<button type="button" class="chip" data-percent="${p}">${p} %</button>`).join('')}</div>
        <p class="small" data-part-sum aria-live="polite"></p>
      </div>
      <p class="small muted">Rabatter: skriv priset efter rabatt. En negativ rad (t.ex. en kupong) skrivs med minus.</p>
      <div class="actions">
        ${index >= 0 ? '<button type="button" class="danger" data-remove>Ta bort</button>' : ''}
        <button type="button" class="secondary" data-close>Avbryt</button><button>Spara</button>
      </div>
    </form>`, (d) => {
    const form = $('form', d);
    const percentOf = () => {
      const v = form.percent.value.replace(/[\s%]/g, '').replace(',', '.');
      const p = /^\d+(\.\d+)?$/.test(v) ? Math.round(Number(v) * 100) / 100 : NaN;
      return p <= 100 ? p : NaN;
    };
    const drawPart = () => {
      const price = parseKr(form.price.value);
      const percent = percentOf();
      $('[data-part-row]', d).hidden = !form.shared.checked;
      const ok = price !== null && !Number.isNaN(price) && !Number.isNaN(percent);
      const part = ok ? potPart({ price, shared: percent > 0, percent }) : 0;
      $('[data-part-sum]', d).textContent = ok ? `Potten betalar ${kr(part)}. Eget inköp: ${kr(price - part)}.` : 'Skriv ett pris och en andel mellan 0 och 100.';
    };
    form.addEventListener('input', drawPart);
    $$('[data-percent]', d).forEach((b) => (b.onclick = () => { form.percent.value = b.dataset.percent; drawPart(); }));
    drawPart();
    form.onsubmit = (ev) => {
      ev.preventDefault();
      const f = ev.target;
      const price = parseKr(f.price.value);
      if (price === null || Number.isNaN(price)) return toast('Ange ett pris', true);
      const percent = f.shared.checked ? percentOf() : 100;
      if (Number.isNaN(percent)) return toast('Ange en andel mellan 0 och 100 %', true);
      const next = { ...it, name: f.name.value.trim(), price, shared: f.shared.checked && percent > 0, uncertain: false };
      if (percent > 0 && percent < 100) next.percent = percent;
      else delete next.percent;
      if (index >= 0) items[index] = next;
      else items.push(next);
      d.close();
      rerender();
    };
    $('[data-remove]', d)?.addEventListener('click', () => { items.splice(index, 1); d.close(); rerender(); });
  });
}

function photoViewer(src) {
  dialog(`
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px">
      <h2 style="margin:0">Kvittot</h2><button class="secondary" data-close>Stäng</button>
    </div>
    <p class="small muted" style="margin:0 0 10px">Tryck på bilden för att zooma.</p>
    <div style="overflow:auto;max-height:70vh;border-radius:14px;background:var(--bg)">
      <img src="${src}" alt="Kvittofoto" data-zoom style="display:block;width:100%;cursor:zoom-in">
    </div>`, (d) => {
    const img = $('[data-zoom]', d);
    img.onclick = () => {
      const zoomed = img.style.width === '220%';
      img.style.width = zoomed ? '100%' : '220%';
      img.style.cursor = zoomed ? 'zoom-in' : 'zoom-out';
    };
  });
}

const receiptPhotos = new Map();
async function showReceiptPhoto(id) {
  try {
    if (!receiptPhotos.has(id)) {
      toast('Hämtar kvittot…');
      const r = await api('receiptImage', { id });
      receiptPhotos.set(id, `data:${r.mime};base64,${r.data}`);
    }
    photoViewer(receiptPhotos.get(id));
  } catch (err) {
    toast('Kunde inte hämta kvittot: ' + err.message, true);
  }
}

function editItemsDialog(e) {
  const items = e.items.map((it) => ({ ...it }));
  const d = dialog(`
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
      <h2 style="margin:0">Varor · ${esc(e.store || 'Kvitto')}</h2>
      ${e.receipt ? `<button class="secondary" data-photo>${IC.image} Kvitto</button>` : ''}
    </div>
    <p class="small muted">Bocka i det som var gemensamt. Tryck på pennan för att rätta en vara eller låta potten betala bara en del av den.</p>
    <div data-editor></div>
    <div class="sum-line"><span>Gemensamt</span><strong data-shared></strong></div>
    <div class="actions"><button type="button" class="secondary" data-close>Avbryt</button><button data-save>Spara</button></div>`, (dd) => {
    $('[data-photo]', dd)?.addEventListener('click', () => showReceiptPhoto(e.receipt));
  });
  const draw = () => {
    $('[data-editor]', d).innerHTML = itemsEditorHTML(items);
    bindItemsEditor($('[data-editor]', d), items, draw);
    $('[data-shared]', d).textContent = kr(itemsShared(items));
  };
  draw();
  $('[data-save]', d).onclick = async () => {
    const shared = itemsShared(items);
    if (!shared) return toast('Minst en vara måste vara gemensam, annars kan du ta bort utlägget.', true);
    const entry = { ...e, items: items.map(savedItem), amount: shared, note: splitNote(items) };
    if (await mutate('save', { entry }, `#${e.id} sparad`)) d.close();
  };
}

// ---------- add expense ----------
let addMode = 'scan';

function addExpense() {
  const tabs = [['scan', 'Kvitto'], ['manual', 'Skriv in'], ['refund', 'Tillbaka'], ['swish', 'Swish']];
  view.innerHTML = `
    <div class="seg" role="group">${tabs.map(([k, t]) => `<button data-mode="${k}" aria-pressed="${addMode === k}">${t}</button>`).join('')}</div>
    <div id="addBody"></div>`;
  $$('[data-mode]').forEach((b) => (b.onclick = () => { addMode = b.dataset.mode; addExpense(); }));
  ({ scan: scanForm, manual: manualForm, refund: refundForm, swish: swishForm })[addMode]($('#addBody'));
}

function scanForm(root) {
  if (scanned) {
    const sc = scanned;
    root.innerHTML = `
      <div class="card" style="display:flex;align-items:center;gap:14px;padding:14px">
        <button data-photo aria-label="Visa kvittot" style="padding:0;min-height:0;background:none;border:0;flex:none"><img src="${sc.thumb}" alt="" style="width:56px;height:72px;object-fit:cover;border-radius:12px;border:1px solid var(--line);display:block"></button>
        <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:2px">
          <strong style="font-size:17px">${esc(sc.store || 'Kvitto')}</strong>
          <span class="small muted">${esc(dateLabel(sc.date))} · ${sc.items.length} varor · läst på ${sc.secs.replace('.', ',')} s</span>
        </div>
        <label class="icon-btn" for="cam" aria-label="Fota igen" style="margin:0;cursor:pointer">${IC.camera}</label>
      </div>
      <input type="file" id="cam" accept="image/*" capture="environment" hidden>
      <input type="file" id="pick" accept="image/*" hidden>
      <p id="scanStatus" class="small muted"></p>
      <img id="preview" class="preview" hidden alt="">
      <div id="scanResult"></div>`;
    $('#cam').onchange = onReceipt;
    $('#pick').onchange = onReceipt;
    $('[data-photo]', root).onclick = () => photoViewer(sc.image);
    renderScan();
    return;
  }
  root.innerHTML = `
    <div class="card">
      <h2>Fota kvittot</h2>
      <p class="muted small">Bilden skickas till Googles AI-tjänst Gemini, som läser av varor och priser. På gratisnivån får Google använda innehållet för att förbättra sina tjänster, så fota bara kvittot.</p>
      <div class="actions">
        <label class="btn" for="cam" style="margin:0;color:var(--accent-ink)">${IC.camera} Ta kort</label>
        <label class="btn secondary" for="pick" style="margin:0;color:var(--ink)">Välj bild</label>
      </div>
      <input type="file" id="cam" accept="image/*" capture="environment" hidden>
      <input type="file" id="pick" accept="image/*" hidden>
      <p id="scanStatus" class="small muted"></p>
      <img id="preview" class="preview" hidden alt="">
    </div>
    <div id="scanResult"></div>`;
  $('#cam').onchange = onReceipt;
  $('#pick').onchange = onReceipt;
  if (scanned) renderScan();
}

async function downscale(file, max) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85);
}

async function onReceipt(ev) {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  scanned = null;
  if (!$('#scanResult')) scanForm($('#addBody'));
  $('#scanResult').innerHTML = '';
  const st = $('#scanStatus');
  st.innerHTML = '<span class="spinner"></span> Läser kvittot…';
  const t0 = performance.now();
  try {
    const dataUrl = await downscale(file, 1600);
    $('#preview').src = dataUrl;
    $('#preview').hidden = false;
    const r = await api('scanReceipt', { image: dataUrl.split(',')[1], mime: 'image/jpeg' }, 90000);
    const { items, total } = itemsFromLines(r.receipt.lines);
    const { date, doubt } = receiptDate(r.receipt.date, S.today);
    scanned = {
      image: dataUrl,
      receipt: r.receiptFile || '',
      thumb: await downscale(file, 240),
      store: r.receipt.store || '',
      date,
      dateDoubt: doubt,
      items: items.map((it) => ({ name: it.name, price: it.price, discount: it.discount, pant: it.pant, uncertain: it.uncertain, shared: true })),
      total,
      lines: r.receipt.lines,
      secs: ((performance.now() - t0) / 1000).toFixed(1),
    };
    scanForm($('#addBody'));
  } catch (err) {
    st.textContent = '';
    toast('Kunde inte läsa kvittot: ' + err.message, true);
  }
}

function renderScan() {
  const sc = scanned;
  const root = $('#scanResult');
  if (!sc || !root) return;
  if (!sc.items.length) {
    root.innerHTML = `<div class="card"><p>Hittade inga varor på bilden. Fota kvittot rakt ovanifrån, eller skriv in beloppet under "Skriv in".</p></div>`;
    return;
  }
  const all = itemsTotal(sc.items);
  const shared = itemsShared(sc.items);
  const matches = sc.total !== null && all === sc.total;
  root.innerHTML = `
    ${sc.dateDoubt ? `<p class="check bad" id="dateDoubt">${IC.alert} Datumet lästes som ${esc(sc.dateDoubt)}, vilket verkar fel. Dagens datum används. Ändra det längre ner om det behövs.</p>` : ''}
    <div class="section-head"><h2>Vad var gemensamt?</h2><button class="link" data-photo2>${IC.image} Jämför med kvittot</button></div>
    <p class="small muted" style="margin:0 6px 8px">Tryck på pennan om potten bara ska betala en del av en vara.</p>
    <div class="card list" data-editor>${itemsEditorHTML(sc.items)}</div>
    <p class="check ${matches ? 'ok' : 'bad'}">${matches ? `${IC.check} Summerar till kvittots ${kr(sc.total)}` : `${IC.alert} Varorna blir ${kr(all)} men kvittots total är ${sc.total === null ? 'okänd' : kr(sc.total)}. Kontrollera beloppen.`}</p>
    <div class="actions"><button class="secondary" id="allOn">Alla gemensamma</button><button class="secondary" id="allOff">Inga</button></div>
    <div class="card">
      <div class="grid2">
        <div><label style="margin-top:0">Butik</label><input id="sStore" value="${esc(sc.store)}"></div>
        <div><label style="margin-top:0">Datum</label><input id="sDate" type="date" value="${esc(sc.date)}"></div>
      </div>
      <label>Betalare</label><select id="sPayer">${personOptions(S.me)}</select>
      <details style="margin-top:12px"><summary class="small muted">Kvittots rader enligt Gemini</summary><pre class="lines">${esc(sc.lines.map((l) => `${l.type.padEnd(12)} ${l.amount == null ? ''.padStart(9) : String(l.amount).padStart(9)}  ${l.text}`).join('\n'))}</pre></details>
    </div>
    <div class="scan-pad"></div>
    <div class="save-bar"><span class="sum"><span>Gemensamt</span><strong>${kr(shared)}</strong></span><button id="saveScan" ${shared ? '' : 'disabled'}>Spara köp</button></div>`;
  bindItemsEditor($('[data-editor]', root), sc.items, renderScan);
  $('[data-photo2]', root).onclick = () => photoViewer(sc.image);
  $('#allOn').onclick = () => { sc.items.forEach((i) => (i.shared = true)); renderScan(); };
  $('#allOff').onclick = () => { sc.items.forEach((i) => (i.shared = false)); renderScan(); };
  $('#sStore').oninput = (e) => (sc.store = e.target.value);
  $('#sDate').oninput = (e) => { sc.date = e.target.value; sc.dateDoubt = ''; $('#dateDoubt')?.remove(); };
  $('#saveScan').onclick = async () => {
    const entry = {
      type: 'utlagg', person: $('#sPayer').value, date: sc.date, store: sc.store, amount: shared, receipt: sc.receipt,
      items: sc.items.map(savedItem),
      note: splitNote(sc.items),
    };
    if (await mutate('save', { entry }, `Utlägg ${kr(shared)} sparat`)) {
      scanned = null;
      location.hash = '#/';
    }
  };
}

function manualForm(root) {
  root.innerHTML = `
    <div class="card">
      <h2>Gemensamt köp</h2>
      <form>
        <label>Belopp (kr)</label><input name="amount" inputmode="decimal" required placeholder="0">
        <label>Butik / vad</label><input name="store" placeholder="t.ex. ICA, el, hyra">
        <div class="grid2">
          <div><label>Datum</label><input name="date" type="date" value="${S.today}" required></div>
          <div><label>Betalare</label><select name="person">${personOptions(S.me)}</select></div>
        </div>
        <label>Beskrivning</label><input name="note">
        <div class="actions"><button>Spara utlägg</button></div>
      </form>
    </div>`;
  $('form', root).onsubmit = async (ev) => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(ev.target));
    const amount = parseKr(f.amount);
    if (!amount) return toast('Ange ett belopp', true);
    if (await mutate('save', { entry: { type: 'utlagg', ...f, amount } }, `Utlägg ${kr(amount)} sparat`)) location.hash = '#/';
  };
}

function refundForm(root) {
  root.innerHTML = `
    <div class="card">
      <h2>Pengar tillbaka</h2>
      <p class="muted small">När ni får tillbaka pengar för något gemensamt, till exempel en avbokning eller en retur. Beloppet blir tillgängligt i potten igen, och den som fick pengarna räknas som att den har dem.</p>
      <form>
        <label>Belopp (kr)</label><input name="amount" inputmode="decimal" required placeholder="0">
        <label>Från vem / vad</label><input name="store" placeholder="t.ex. hotellet, retur på ICA">
        <div class="grid2">
          <div><label>Datum</label><input name="date" type="date" value="${S.today}" required></div>
          <div><label>Vem fick pengarna</label><select name="person">${personOptions(S.me)}</select></div>
        </div>
        <label>Beskrivning</label><input name="note">
        <div class="actions"><button>Spara</button></div>
      </form>
    </div>`;
  $('form', root).onsubmit = async (ev) => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(ev.target));
    const amount = parseKr(f.amount);
    if (!amount || amount < 0) return toast('Ange ett belopp', true);
    if (await mutate('save', { entry: { type: 'aterbetalning', ...f, amount } }, `${kr(amount)} tillbaka sparat`)) location.hash = '#/';
  };
}

function swishForm(root) {
  const o = other();
  root.innerHTML = `
    <div class="card">
      <h2>Registrera en swish</h2>
      <p class="muted small">När ni har swishat varandra för att gå jämnt ut.</p>
      <form>
        <div class="grid2">
          <div><label>Från</label><select name="from">${personOptions(S.me)}</select></div>
          <div><label>Till</label><select name="to">${personOptions(o?.key)}</select></div>
        </div>
        <div class="grid2">
          <div><label>Belopp (kr)</label><input name="amount" inputmode="decimal" required value="${S.summary.settlement ? krInput(S.summary.settlement.amount) : ''}"></div>
          <div><label>Datum</label><input name="date" type="date" value="${S.today}" required></div>
        </div>
        <div class="actions"><button>Spara swish</button></div>
      </form>
    </div>`;
  $('form', root).onsubmit = async (ev) => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(ev.target));
    const amount = parseKr(f.amount);
    if (!amount) return toast('Ange ett belopp', true);
    if (await mutate('save', { entry: { type: 'swish', ...f, amount } }, 'Swish registrerad')) location.hash = '#/';
  };
}

// ---------- history ----------
let historyFilter = 'alla';

function historyView() {
  const filters = [['alla', 'Alla'], ['utlagg', 'Utlägg'], ['inkomst', 'Inkomster'], ['swish', 'Swish']];
  const list = S.entries
    .filter((e) => historyFilter === 'alla' || e.type === historyFilter || (historyFilter === 'utlagg' && e.type === 'aterbetalning'))
    .sort((a, b) => b.id - a.id);
  view.innerHTML = `
    <div class="seg" role="group">${filters.map(([k, t]) => `<button data-f="${k}" aria-pressed="${historyFilter === k}">${t}</button>`).join('')}</div>
    <div class="card list">${list.length ? `<ul class="list-ul">${list.map(entryRow).join('')}</ul>` : '<p class="empty">Inga poster.</p>'}</div>
    <div class="card">
      <h2>Ändringslogg</h2>
      <p class="muted small">Allt som lagts till, ändrats eller tagits bort. Hela loggen finns i fliken "Logg" i Google-arket.</p>
      ${S.log.length ? S.log.slice(0, 40).map((l) => `<div class="row small"><span class="label">${dateLabel(l.at)} ${new Date(l.at).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' })}</span><span class="value">${esc(nameOf(l.person))} · ${esc(l.action)}${l.id ? ` #${l.id}` : ''}</span></div>`).join('') : '<p class="empty">Tom.</p>'}
    </div>`;
  $$('[data-f]').forEach((b) => (b.onclick = () => { historyFilter = b.dataset.f; historyView(); }));
  bindEntryRows();
}

// ---------- settings ----------
function settings() {
  const pcts = S.entries.filter((e) => e.type === 'procent' && !e.deleted).sort((a, b) => (a.month < b.month ? 1 : -1));
  const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window;
  view.innerHTML = `
    ${installGuide({ dismissible: false })}
    <div class="card">
      <h2>Notiser</h2>
      <p class="small">${S.push ? '✓ Notiser är på för minst en av dina enheter.' : 'Notiser är av.'}</p>
      ${pushSupported ? '' : '<p class="small muted">Den här webbläsaren stöder inte notiser. På iPhone: lägg till appen på hemskärmen först och öppna den därifrån.</p>'}
      <div class="actions">${pushSupported ? `<button id="push">${S.push ? 'Slå på för den här enheten igen' : 'Slå på notiser'}</button>` : ''}</div>
      <p class="small muted">Du får en notis när ${esc(other()?.named ? other().name : 'din partner')} lägger in något, när det är dags att swisha, och påminnelser om inkomster.</p>
      <p class="small">${S.reminders ? '✓ Dagliga påminnelser kl. 9 är aktiva.' : 'Dagliga påminnelser är inte aktiverade.'}</p>
      ${S.reminders ? '' : '<div class="actions"><button class="secondary" id="reminders">Aktivera påminnelser</button></div>'}
    </div>

    <div class="card">
      <h2>Procentsats</h2>
      <p class="small">Just nu: <strong>${S.summary.percent ?? '–'} %</strong> av varje inkomst efter skatt går till potten.</p>
      ${pcts.map((p) => `<div class="row small"><span class="label">Från ${monthName(p.month, true)}</span><span class="value">${p.amount / 100} % <button class="link" data-pid="${p.id}">ändra</button></span></div>`).join('')}
      <div class="actions"><button class="secondary" id="newPct">Ny procentsats</button></div>
    </div>

    <div class="card">
      <h2>Personer</h2>
      ${S.people.map((p) => `
        <h3><i class="dot ${personClass(p.key)}"></i>${esc(p.name)}${p.key === S.me ? ' (du)' : ''}</h3>
        <div class="grid2">
          <div><label>Namn</label><input data-set="namn:${esc(p.key)}" value="${esc(p.name)}"></div>
          <div><label>Swish-nummer</label><input data-set="swish:${esc(p.key)}" inputmode="tel" value="${esc(p.swish)}" placeholder="07…"></div>
        </div>`).join('')}
    </div>

    <div class="card">
      <h2>Gemensamt</h2>
      <label>Föreslå swish när skillnaden är minst (kr)</label>
      <input data-set="tröskel" inputmode="decimal" value="${krInput(S.threshold)}">
      <label>Löningsdag (dag i månaden)</label>
      <input data-set="löningsdag" inputmode="numeric" value="${S.summary.payday}">
      <p class="small muted">Appen ber om månadens inkomst först efter den här dagen.</p>
    </div>

    <div class="card">
      <h2>Inloggning</h2>
      <p class="small muted">Din inloggning är en personlig länk. Har den hamnat hos fel person kan du skapa en ny. Den gamla slutar då fungera direkt, även på dina andra enheter.</p>
      <div class="actions"><button class="secondary" id="rotateMe">Ny inloggningslänk för mig</button></div>
      ${S.admin === S.me && other() ? `<div class="actions"><button class="secondary" id="rotateOther">Ny länk för ${esc(other().name)}</button></div>` : ''}
    </div>

    <a class="alert news-link" href="#/nyheter"><span class="ic">${IC.history}</span><span class="txt"><strong>Nyheter i appen</strong><span>Vad som har ändrats och lagts till</span></span>${IC.chevron}</a>

    <div class="card">
      <h2>Utvecklarmeny</h2>
      <p class="small muted">Inloggad som ${esc(nameOf(S.me))}.</p>
      <div class="actions">
        <a class="btn secondary" href="dev/#token=${encodeURIComponent(token())}">Testsida</a>
        <button class="secondary" id="logout">Logga ut</button>
      </div>
    </div>`;

  $$('[data-set]').forEach((inp) => (inp.onchange = () => {
    const key = inp.dataset.set;
    if (key.startsWith('swish:') && inp.value.trim() && !normalizeSwish(inp.value)) return toast('Skriv ett svenskt mobilnummer, till exempel 070 123 45 67.', true);
    const value = key === 'tröskel' ? String((parseKr(inp.value) ?? 0) / 100) : key.startsWith('swish:') ? normalizeSwish(inp.value) || '' : inp.value;
    mutate('setSetting', { key, value }, 'Sparat');
  }));
  bindInstallGuide();
  $('#rotateMe').onclick = () => rotateLogin(S.me);
  $('#rotateOther')?.addEventListener('click', () => rotateLogin(other().key));
  $('#push')?.addEventListener('click', enablePush);
  $('#reminders')?.addEventListener('click', () => mutate('installReminders', {}, 'Påminnelser aktiverade'));
  $('#newPct').onclick = () => percentDialog(null);
  $$('[data-pid]').forEach((b) => (b.onclick = () => percentDialog(S.entries.find((e) => e.id === Number(b.dataset.pid)))));
  $('#logout').onclick = async () => {
    if (await confirmDialog('Logga ut på den här enheten? Du behöver din länk eller kod för att logga in igen.', 'Logga ut')) {
      store('token', '');
      S = null;
      renderLogin();
    }
  };
}

async function rotateLogin(person) {
  const mine = person === S.me;
  const name = nameOf(person);
  const text = mine
    ? 'Skapa en ny inloggningslänk? Den gamla slutar fungera direkt. Den här enheten fortsätter vara inloggad, men dina andra enheter behöver den nya länken.'
    : `Skapa en ny inloggningslänk för ${name}? ${name}s gamla länk slutar fungera direkt, och du behöver skicka den nya till ${name}.`;
  if (!(await confirmDialog(text, 'Skapa ny länk'))) return;
  try {
    const r = await api('rotateToken', { person });
    const link = `${location.origin}${location.pathname}#token=${encodeURIComponent(r.newToken)}`;
    if (mine) {
      store('token', r.newToken);
      await saveSwConfig().catch(() => {});
    }
    S = r;
    render();
    dialog(`
      <h2>${mine ? 'Din nya inloggningslänk' : `Ny länk för ${esc(name)}`}</h2>
      <p class="small muted">${mine ? 'Öppna den på dina andra enheter.' : `Skicka den till ${esc(name)}, och bara till ${esc(name)}.`} Den gamla länken fungerar inte längre.</p>
      <textarea rows="3" readonly>${esc(link)}</textarea>
      <div class="actions"><button class="secondary" data-copy-link>Kopiera</button><button data-close>Klar</button></div>`, (d) => {
      $('textarea', d).onclick = (e) => e.target.select();
      $('[data-copy-link]', d).onclick = async () => {
        try { await navigator.clipboard.writeText(link); toast('Länken är kopierad'); } catch { $('textarea', d).select(); }
      };
    });
  } catch (err) {
    toast(err.message, true);
  }
}

function percentDialog(e) {
  dialog(`
    <h2>${e ? 'Ändra procentsats' : 'Ny procentsats'}</h2>
    <form>
      <div class="grid2">
        <div><label>Procent</label><input name="pct" inputmode="decimal" required value="${e ? e.amount / 100 : ''}"></div>
        <div><label>Gäller från</label><input name="month" type="month" required value="${e ? e.month : S.summary.month}"></div>
      </div>
      <p class="small muted">Gäller inkomster från och med den månaden. Tidigare månader räknas med den sats som gällde då.</p>
      <div class="actions">${e ? '<button type="button" class="danger" data-del>Ta bort</button>' : ''}<button type="button" class="secondary" data-close>Avbryt</button><button>Spara</button></div>
    </form>`, (d) => {
    $('form', d).onsubmit = async (ev) => {
      ev.preventDefault();
      const f = Object.fromEntries(new FormData(ev.target));
      const pct = Number(String(f.pct).replace(',', '.'));
      if (!(pct >= 0 && pct <= 100)) return toast('Procent måste vara 0–100', true);
      const entry = { ...(e || {}), type: 'procent', month: f.month, amount: Math.round(pct * 100) };
      if (await mutate('save', { entry }, 'Procentsats sparad')) d.close();
    };
    $('[data-del]', d)?.addEventListener('click', async () => {
      d.close();
      if (await confirmDialog('Ta bort den här procentsatsen?', 'Ta bort')) mutate('delete', { id: e.id }, 'Borttagen');
    });
  });
}

// ---------- push ----------
function b64urlToBytes(s) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

async function saveSwConfig() {
  const cache = await caches.open('config');
  await cache.put('/config', new Response(JSON.stringify({ api: apiUrl(), token: token() })));
}

async function enablePush() {
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('Notiser är inte tillåtna i webbläsaren');
    await saveSwConfig();
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (sub) await sub.unsubscribe();
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(S.vapidPublicKey) });
    await api('subscribe', { subscription: sub.toJSON() });
    await refresh(true);
    toast('Notiser påslagna');
  } catch (err) {
    toast(err.message, true);
  }
}

// ---------- new version ----------
// The workflow publishes version.json next to the app; a different value than the
// one baked into this file means a newer app is out.
const APP_VERSION = '__VERSION__';

async function checkVersion() {
  try {
    const res = await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    const { version } = await res.json();
    if (version && version !== APP_VERSION) $('#update').hidden = false;
  } catch {}
}

// ---------- news ----------
let news = null;
async function loadNews() {
  if (news) return news;
  try {
    news = await (await fetch(`changelog.json?v=${APP_VERSION}`)).json();
  } catch {
    news = [];
  }
  return news;
}

function newsCard() {
  if (!news || !news.length || load('newsSeen') === news[0].id) return '';
  if (!load('newsSeen')) { store('newsSeen', news[0].id); return ''; }
  return `<a class="alert news-link" href="#/nyheter"><span class="ic">${IC.history}</span><span class="txt"><strong>Nytt i appen: ${esc(news[0].title)}</strong><span>Läs vad som har ändrats</span></span>${IC.chevron}</a>`;
}

function newsView() {
  if (!news) {
    view.innerHTML = '<p class="empty"><span class="spinner"></span> Hämtar…</p>';
    loadNews().then(() => route() === 'nyheter' && newsView());
    return;
  }
  if (news.length) store('newsSeen', news[0].id);
  const dateText = (d) => { const [y, m, day] = d.split('-'); return `${Number(day)} ${MONTHS[Number(m) - 1]} ${y}`; };
  view.innerHTML = news.length
    ? news.map((n) => `
      <div class="card news">
        <span class="small muted">${dateText(n.date)}</span>
        <h2>${esc(n.title)}</h2>
        <ul>${n.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>
      </div>`).join('')
    : '<div class="card"><p class="empty">Inga nyheter än.</p></div>';
}

// ---------- start ----------
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').then(() => token() && saveSwConfig()).catch(() => {});
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'push') refresh(true); });
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  checkVersion();
  if (S) refresh(true);
});
$('#reloadApp').onclick = () => location.reload();
setTimeout(checkVersion, 3000);
setInterval(checkVersion, 5 * 60 * 1000);
loadNews().then(() => { if (S && route() === '') render(); });
$('#refresh').innerHTML = IC.refresh;
$('#refresh').onclick = () => refresh();
for (const [tab, icon] of [['', 'home'], ['inkomster', 'chart'], ['ny', 'plus'], ['historik', 'history']]) {
  $(`#tabs a[data-tab="${tab}"]`).innerHTML = IC[icon];
}

if (token()) {
  view.innerHTML = '<p class="empty"><span class="spinner"></span> Hämtar…</p>';
  refresh();
} else {
  renderLogin();
}
