// The app's API: read the whole state, add/change/remove entries, settings.
// Every write runs under a script lock, is logged in the "Logg" sheet and tells the
// other person with a push notification.

var TYPES = ['inkomst', 'aterkommande', 'utlagg', 'aterbetalning', 'swish', 'procent'];
var DEFAULT_THRESHOLD = 50000;

// Sorted so replacing a token never reorders people (order decides colours and admin).
function people() {
  var tokens = readJson('TOKENS', {});
  var seen = {};
  return Object.keys(tokens).map(function (t) { return tokens[t]; }).filter(function (p) {
    if (seen[p]) return false;
    seen[p] = true;
    return true;
  }).sort();
}

// The admin (who may set the Gemini key or move data between person keys) is the
// person in ADMIN, or else the first person in TOKENS.
function adminUser() {
  var admin = props().getProperty('ADMIN');
  if (!admin) {
    admin = people()[0];
    if (admin) props().setProperty('ADMIN', admin);
  }
  return admin;
}

// Names are registered in the app and kept in the sheet ("Inställningar", namn:<key>);
// until then a person is "Person 1" / "Person 2".
function nameOf(person, settings) {
  var name = (settings || Store.settings())['namn:' + person];
  if (name) return name;
  var i = people().indexOf(person);
  return i >= 0 ? 'Person ' + (i + 1) : person;
}

function kr(ore) {
  var neg = ore < 0;
  var s = Math.abs(ore);
  var whole = String(Math.floor(s / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  var dec = s % 100;
  return (neg ? '−' : '') + whole + (dec ? ',' + (dec < 10 ? '0' : '') + dec : '') + ' kr';
}

function today() {
  return Utilities.formatDate(new Date(), 'Europe/Stockholm', 'yyyy-MM-dd');
}

function handleAppAction(user, req) {
  switch (req.action) {
    case 'state':
      return buildState(user);
    case 'save':
      return withLock(function () { return saveEntry(user, req.entry || {}); });
    case 'delete':
      return withLock(function () { return deleteEntry(user, Number(req.id)); });
    case 'setSetting':
      return withLock(function () { return changeSetting(user, String(req.key || ''), req.value); });
    case 'receiptImage':
      return receiptImageFor(String(req.id || ''));
    case 'rotateToken':
      return withLock(function () { return rotateToken(user, String(req.person || user)); });
    case 'installReminders':
      return withLock(function () { installReminders(); return buildState(user); });
    case 'renamePeople':
      if (user !== adminUser()) return { ok: false, error: 'only admin' };
      return withLock(function () { renamePeople(req.map || {}); return buildState(req.map[user] || user); });
    default:
      return null;
  }
}

function withLock(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return fn();
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    lock.releaseLock();
  }
}

function buildState(user) {
  var settings = Store.settings();
  var entries = Store.entries().map(Store.strip);
  var ps = people();
  var summary = Ledger.compute(entries, ps, today(), { payday: settings['löningsdag'] });
  var subs = readJson('SUBSCRIPTIONS', {});
  return {
    ok: true,
    me: user,
    today: today(),
    people: ps.map(function (p) {
      return { key: p, name: nameOf(p, settings), named: !!settings['namn:' + p], swish: settings['swish:' + p] || '', intro: !!settings['intro:' + p] };
    }),
    threshold: settings['tröskel'] ? Math.round(Number(settings['tröskel']) * 100) : DEFAULT_THRESHOLD,
    entries: entries,
    summary: summary,
    log: Store.recentLog(100),
    push: Object.keys(subs).some(function (k) { return subs[k].user === user; }),
    reminders: remindersInstalled(),
    admin: adminUser(),
    vapidPublicKey: vapidKeys().publicKey,
  };
}

function isMonth(s) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(s || ''));
}

function isDate(s) {
  return /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(String(s || ''));
}

function money(v) {
  if (v === null || v === undefined || v === '') return null;
  var n = Number(v);
  if (!isFinite(n)) throw new Error('Ogiltigt belopp: ' + v);
  return Math.round(n);
}

// Amounts arrive in öre from the app.
function cleanEntry(input, existing, user) {
  var ps = people();
  var type = existing ? existing.type : String(input.type || '');
  if (TYPES.indexOf(type) < 0) throw new Error('Okänd posttyp: ' + type);
  var e = {
    type: type,
    person: '', date: '', month: '', amount: null, forecast: null,
    store: '', note: String(input.note || '').slice(0, 500), items: null, from: '', to: '', endMonth: '', receipt: '',
  };
  if (type === 'inkomst') {
    e.person = String(input.person || user);
    e.month = String(input.month || '');
    e.amount = money(input.amount);
    e.forecast = money(input.forecast);
    if (ps.indexOf(e.person) < 0) throw new Error('Okänd person');
    if (!isMonth(e.month)) throw new Error('Ogiltig månad');
    if (e.amount === null && e.forecast === null) throw new Error('Ange prognos eller faktisk inkomst');
    if ((e.amount !== null && e.amount < 0) || (e.forecast !== null && e.forecast < 0)) throw new Error('Inkomst kan inte vara negativ');
  } else if (type === 'aterkommande') {
    e.person = String(input.person || user);
    e.month = String(input.month || '');
    e.endMonth = String(input.endMonth || '');
    e.amount = money(input.amount);
    if (ps.indexOf(e.person) < 0) throw new Error('Okänd person');
    if (!isMonth(e.month)) throw new Error('Ogiltig startmånad');
    if (e.endMonth && (!isMonth(e.endMonth) || e.endMonth < e.month)) throw new Error('Slutmånaden måste vara samma eller efter startmånaden');
    if (e.amount === null || e.amount < 0) throw new Error('Ange ett belopp per månad');
  } else if (type === 'utlagg') {
    e.person = String(input.person || user);
    e.date = String(input.date || today());
    e.amount = money(input.amount);
    e.store = String(input.store || '').slice(0, 100);
    e.items = cleanItems(input.items);
    e.receipt = /^[A-Za-z0-9_-]{10,200}$/.test(String(input.receipt || '')) ? String(input.receipt) : '';
    if (ps.indexOf(e.person) < 0) throw new Error('Okänd person');
    if (!isDate(e.date)) throw new Error('Ogiltigt datum');
    if (e.amount === null || e.amount === 0) throw new Error('Ange ett belopp');
  } else if (type === 'aterbetalning') {
    e.person = String(input.person || user);
    e.date = String(input.date || today());
    e.amount = money(input.amount);
    e.store = String(input.store || '').slice(0, 100);
    if (ps.indexOf(e.person) < 0) throw new Error('Okänd person');
    if (!isDate(e.date)) throw new Error('Ogiltigt datum');
    if (e.amount === null || e.amount <= 0) throw new Error('Ange ett belopp');
  } else if (type === 'swish') {
    e.from = String(input.from || user);
    e.to = String(input.to || '');
    e.date = String(input.date || today());
    e.amount = money(input.amount);
    if (ps.indexOf(e.from) < 0 || ps.indexOf(e.to) < 0 || e.from === e.to) throw new Error('Ogiltig avsändare eller mottagare');
    if (!isDate(e.date)) throw new Error('Ogiltigt datum');
    if (e.amount === null || e.amount <= 0) throw new Error('Ange ett belopp');
  } else if (type === 'procent') {
    e.month = String(input.month || '');
    e.amount = money(input.amount);
    if (!isMonth(e.month)) throw new Error('Ogiltig månad');
    if (e.amount === null || e.amount < 0 || e.amount > 10000) throw new Error('Procentsatsen måste vara 0–100');
  }
  return e;
}

function describe(e, settings) {
  switch (e.type) {
    case 'inkomst':
      return e.amount !== null
        ? 'inkomst för ' + e.month + ': ' + kr(e.amount)
        : 'inkomstprognos för ' + e.month + ': ' + kr(e.forecast);
    case 'aterkommande':
      return 'fast inkomst ' + kr(e.amount) + '/mån från ' + e.month + (e.endMonth ? ' till ' + e.endMonth : '');
    case 'utlagg':
      return 'utlägg ' + kr(e.amount) + (e.store ? ' på ' + e.store : '');
    case 'aterbetalning':
      return 'pengar tillbaka ' + kr(e.amount) + (e.store ? ' från ' + e.store : '') + ' till ' + nameOf(e.person, settings);
    case 'swish':
      return 'swish ' + kr(e.amount) + ' från ' + nameOf(e.from, settings) + ' till ' + nameOf(e.to, settings);
    case 'procent':
      return 'procentsats ' + (e.amount / 100) + ' % från ' + e.month;
  }
  return e.type;
}

function saveEntry(user, input) {
  var all = Store.entries();
  var existing = null;
  if (input.id) {
    existing = all.filter(function (x) { return x.id === Number(input.id); })[0];
    if (!existing) throw new Error('Posten finns inte');
    if (existing.deleted) throw new Error('Posten är borttagen');
  }
  var e = cleanEntry(input, existing, user);
  if (!existing && e.type === 'aterkommande') {
    var same = all.filter(function (x) {
      return !x.deleted && x.type === 'aterkommande' && x.person === e.person && x.month === e.month &&
        x.amount === e.amount && (x.endMonth || '') === (e.endMonth || '');
    })[0];
    if (same) {
      var unchanged = buildState(user);
      unchanged.saved = same.id;
      return unchanged;
    }
  }
  if (!existing && e.type === 'inkomst') {
    existing = all.filter(function (x) {
      return !x.deleted && x.type === 'inkomst' && x.person === e.person && x.month === e.month;
    })[0] || null;
  }
  var now = new Date().toISOString();
  var saved;
  if (existing) {
    var before = Store.strip(existing);
    saved = existing;
    Object.keys(e).forEach(function (k) { saved[k] = e[k]; });
    saved.changedAt = now;
    saved.changedBy = user;
    Store.writeEntry(saved);
    Store.log(user, 'ändrad', saved.id, before, saved);
  } else {
    saved = e;
    saved.id = Store.nextId();
    saved.createdAt = now;
    saved.createdBy = user;
    saved.changedAt = '';
    saved.changedBy = '';
    saved.deleted = '';
    Store.writeEntry(saved);
    Store.log(user, 'ny', saved.id, null, saved);
  }
  var settings = Store.settings();
  notifyOthers(user, (existing ? 'ändrade ' : '') + describe(saved, settings) + ' (#' + saved.id + ')', settings);
  var state = buildState(user);
  checkSettlement(state.summary, state.threshold, settings);
  state.saved = saved.id;
  return state;
}

function deleteEntry(user, id) {
  var e = Store.entries().filter(function (x) { return x.id === id; })[0];
  if (!e) throw new Error('Posten finns inte');
  if (e.deleted) return buildState(user);
  var before = Store.strip(e);
  e.deleted = new Date().toISOString();
  e.changedAt = e.deleted;
  e.changedBy = user;
  Store.writeEntry(e);
  Store.log(user, 'borttagen', id, before, e);
  var settings = Store.settings();
  notifyOthers(user, 'tog bort ' + describe(e, settings) + ' (#' + id + ')', settings);
  var state = buildState(user);
  checkSettlement(state.summary, state.threshold, settings);
  return state;
}

var SETTING_KEYS = /^(namn:.+|swish:.+|intro:.+|tröskel|löningsdag)$/;

function changeSetting(user, key, value) {
  if (!SETTING_KEYS.test(key)) throw new Error('Okänd inställning');
  var v = String(value === null || value === undefined ? '' : value).trim().slice(0, 100);
  if (key === 'tröskel' && !(Number(v) >= 0)) throw new Error('Ogiltig gräns');
  if (key === 'löningsdag' && !(/^\d{1,2}$/.test(v) && Number(v) >= 1 && Number(v) <= 31)) throw new Error('Löningsdagen måste vara 1–31');
  if (/^swish:/.test(key)) v = v.replace(/[^\d+]/g, '');
  var before = Store.settings()[key];
  Store.setSetting(key, v);
  Store.log(user, 'inställning', null, { key: key, value: before === undefined ? '' : before }, { key: key, value: v });
  return buildState(user);
}

// Moves everything from one person key to another (e.g. from a name to a neutral key):
// tokens, push subscriptions, queued messages, reminders, settings and sheet rows.
function renamePeople(map) {
  var rename = function (v) { return Object.prototype.hasOwnProperty.call(map, v) ? map[v] : v; };
  var tokens = readJson('TOKENS', {});
  Object.keys(tokens).forEach(function (t) { tokens[t] = rename(tokens[t]); });
  props().setProperty('TOKENS', JSON.stringify(tokens));

  var subs = readJson('SUBSCRIPTIONS', {});
  Object.keys(subs).forEach(function (k) { subs[k].user = rename(subs[k].user); });
  props().setProperty('SUBSCRIPTIONS', JSON.stringify(subs));

  ['INBOX', 'REMINDED'].forEach(function (key) {
    var obj = readJson(key, null);
    if (!obj) return;
    var out = {};
    Object.keys(obj).forEach(function (k) { out[rename(k)] = obj[k]; });
    props().setProperty(key, JSON.stringify(out));
  });
  var settle = readJson('SETTLE_NOTIFIED', null);
  if (settle) {
    settle.from = rename(settle.from);
    props().setProperty('SETTLE_NOTIFIED', JSON.stringify(settle));
  }
  if (props().getProperty('ADMIN')) props().setProperty('ADMIN', rename(props().getProperty('ADMIN')));

  var settings = Store.settings();
  Object.keys(settings).forEach(function (k) {
    var m = k.match(/^(namn|swish):(.+)$/);
    if (m && rename(m[2]) !== m[2]) {
      Store.setSetting(m[1] + ':' + rename(m[2]), settings[k]);
      Store.setSetting(k, '');
    }
  });

  Store.entries().forEach(function (e) {
    var changed = false;
    ['person', 'from', 'to', 'createdBy', 'changedBy'].forEach(function (f) {
      if (e[f] && rename(e[f]) !== e[f]) { e[f] = rename(e[f]); changed = true; }
    });
    if (changed) Store.writeEntry(e);
  });
  Store.log(rename(Object.keys(map)[0]), 'personnycklar', null, null, { map: map });
}

// Receipt items as edited in the app: name, price in öre, whether it was shared, and
// for a partly shared item the percentage the pot pays.
function cleanItems(items) {
  if (!Array.isArray(items)) return null;
  return items.slice(0, 300).map(function (it) {
    var price = Math.round(Number(it && it.price));
    var percent = Math.round(Number(it && it.percent) * 100) / 100;
    var item = {
      name: String((it && it.name) || '').slice(0, 200),
      price: isFinite(price) ? price : 0,
      shared: !(it && it.shared === false),
    };
    if (item.shared && percent > 0 && percent < 100) item.percent = percent;
    return item;
  });
}

// Only photos that belong to an entry can be fetched.
function receiptImageFor(id) {
  var known = Store.entries().some(function (e) { return e.receipt === id; });
  if (!known) return { ok: false, error: 'Kvittobilden finns inte' };
  var img = getReceiptImage(id);
  return { ok: true, mime: img.mime, data: img.data };
}

// Push subscriptions may only point at the browsers' own push services; anything else
// would let a token holder make the script call arbitrary addresses.
var PUSH_HOSTS = /^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]*push\.apple\.com|[a-z0-9.-]*\.notify\.windows\.com)\//;

function isPushEndpoint(url) {
  return typeof url === 'string' && url.length < 2000 && PUSH_HOSTS.test(url);
}

function newToken() {
  var raw = Utilities.getUuid() + Utilities.getUuid() + Date.now();
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw);
  return Utilities.base64EncodeWebSafe(digest).replace(/[=_-]/g, '').slice(0, 22);
}

// Replaces a person's login: the old token stops working at once. Anyone can replace
// their own; only the admin can replace someone else's (a lost phone, a leaked link).
function rotateToken(user, person) {
  if (people().indexOf(person) < 0) throw new Error('Okänd person');
  if (person !== user && user !== adminUser()) throw new Error('Bara administratören kan skapa en ny länk åt någon annan');
  var tokens = readJson('TOKENS', {});
  Object.keys(tokens).forEach(function (t) { if (tokens[t] === person) delete tokens[t]; });
  var token = newToken();
  tokens[token] = person;
  props().setProperty('TOKENS', JSON.stringify(tokens));
  Store.log(user, 'ny inloggning', null, null, { person: person });
  var state = buildState(user);
  state.newToken = token;
  state.newTokenFor = person;
  return state;
}
