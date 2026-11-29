// Push notifications: to the other person when something changes, to the one who
// owes when the difference passes the threshold, and daily income reminders.

var SETTLE_REPEAT_MS = 3 * 24 * 3600 * 1000;
var REMIND_REPEAT_MS = 3 * 24 * 3600 * 1000;
var MONTHS = ['januari', 'februari', 'mars', 'april', 'maj', 'juni', 'juli', 'augusti', 'september', 'oktober', 'november', 'december'];

function monthName(month) {
  return MONTHS[Number(month.slice(5, 7)) - 1] + (month.slice(0, 4) === today().slice(0, 4) ? '' : ' ' + month.slice(0, 4));
}

function safePush(person, message) {
  try {
    return pushTo(person, message);
  } catch (err) {
    console.error('push to ' + person + ' failed: ' + err.message);
    return [];
  }
}

function notifyOthers(user, text, settings) {
  people().forEach(function (p) {
    if (p !== user) safePush(p, { title: nameOf(user, settings), body: text });
  });
}

function checkSettlement(summary, threshold, settings, now) {
  now = now || Date.now();
  var s = summary.settlement;
  var last = readJson('SETTLE_NOTIFIED', null);
  if (!s || s.amount < threshold) {
    if (last) props().deleteProperty('SETTLE_NOTIFIED');
    return false;
  }
  var due = !last || last.from !== s.from || s.amount >= last.amount + threshold || now - last.at >= SETTLE_REPEAT_MS;
  if (!due) return false;
  safePush(s.from, { title: 'Dags att swisha', body: 'Swisha ' + kr(s.amount) + ' till ' + nameOf(s.to, settings) + ' så går ni jämnt ut.' });
  props().setProperty('SETTLE_NOTIFIED', JSON.stringify({ from: s.from, amount: s.amount, at: now }));
  return true;
}

function incomeReminder(person, summary) {
  var mine = summary.missing.filter(function (m) { return m.person === person; });
  var confirm = mine.filter(function (m) { return m.kind === 'bekräfta'; }).map(function (m) { return m.month; });
  var day = Number(today().slice(8, 10));
  var forecast = mine.filter(function (m) { return m.kind === 'prognos' && (m.month === summary.month || day >= 20); })
    .map(function (m) { return m.month; });
  if (confirm.length) {
    return 'Bekräfta din inkomst för ' + confirm.slice(-3).map(monthName).join(', ') + ' (även om den var 0 kr).';
  }
  if (forecast.length) return 'Lägg in din inkomstprognos för ' + forecast.map(monthName).join(' och ') + '.';
  return null;
}

// Runs every morning (time trigger).
function daily() {
  var settings = Store.settings();
  var ps = people();
  var summary = Ledger.compute(Store.entries(), ps, today());
  var last = readJson('REMINDED', {});
  var now = Date.now();
  ps.forEach(function (p) {
    var text = incomeReminder(p, summary);
    if (!text || (last[p] && now - last[p] < REMIND_REPEAT_MS)) return;
    safePush(p, { title: 'Påminnelse', body: text });
    last[p] = now;
  });
  props().setProperty('REMINDED', JSON.stringify(last));
  var threshold = settings['tröskel'] ? Math.round(Number(settings['tröskel']) * 100) : DEFAULT_THRESHOLD;
  checkSettlement(summary, threshold, settings, now);
}

function remindersInstalled() {
  try {
    return ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'daily'; });
  } catch (err) {
    return false;
  }
}

// Run once from the editor (or the app's settings) to start the daily reminders.
function installReminders() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'daily') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('daily').timeBased().everyDays(1).atHour(9).inTimezone('Europe/Stockholm').create();
  return true;
}
