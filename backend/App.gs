// The app's API: read the whole state, add/change/remove entries, settings.
// Every write runs under a script lock, is logged in the "Logg" sheet and tells the
// other person with a push notification.

var TYPES = ['inkomst', 'aterkommande', 'utlagg', 'swish', 'procent'];
var DEFAULT_THRESHOLD = 50000;

function people() {
  var tokens = readJson('TOKENS', {});
  var seen = {};
  return Object.keys(tokens).map(function (t) { return tokens[t]; }).filter(function (p) {
    if (seen[p]) return false;
    seen[p] = true;
    return true;
  });
}

function nameOf(person, settings) {
  return (settings || Store.settings())['namn:' + person] || person;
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
    case 'installReminders':
      return withLock(function () { installReminders(); return buildState(user); });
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
  var summary = Ledger.compute(entries, ps, today());
  var subs = readJson('SUBSCRIPTIONS', {});
  return {
    ok: true,
    me: user,
    today: today(),
    people: ps.map(function (p) {
      return { key: p, name: nameOf(p, settings), swish: settings['swish:' + p] || '' };
    }),
    threshold: settings['tröskel'] ? Math.round(Number(settings['tröskel']) * 100) : DEFAULT_THRESHOLD,
    entries: entries,
    summary: summary,
    log: Store.recentLog(100),
    push: Object.keys(subs).some(function (k) { return subs[k].user === user; }),
    reminders: remindersInstalled(),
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
    store: '', note: String(input.note || '').slice(0, 500), items: null, from: '', to: '', endMonth: '',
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
    e.items = Array.isArray(input.items) ? input.items.slice(0, 300) : null;
    if (ps.indexOf(e.person) < 0) throw new Error('Okänd person');
    if (!isDate(e.date)) throw new Error('Ogiltigt datum');
    if (e.amount === null || e.amount === 0) throw new Error('Ange ett belopp');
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

var SETTING_KEYS = /^(namn:.+|swish:.+|tröskel)$/;

function changeSetting(user, key, value) {
  if (!SETTING_KEYS.test(key)) throw new Error('Okänd inställning');
  var v = String(value === null || value === undefined ? '' : value).trim().slice(0, 100);
  if (key === 'tröskel' && !(Number(v) >= 0)) throw new Error('Ogiltig gräns');
  if (/^swish:/.test(key)) v = v.replace(/[^\d+]/g, '');
  var before = Store.settings()[key];
  Store.setSetting(key, v);
  Store.log(user, 'inställning', null, { key: key, value: before === undefined ? '' : before }, { key: key, value: v });
  return buildState(user);
}
