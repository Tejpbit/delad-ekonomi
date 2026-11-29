// Web app entry point. The app's own actions are in App.gs; the rest serve the dev test page.
// Script properties: TOKENS = {"<token>": "<name>", ...}, VAPID_SUBJECT = mailto:/https: URL.

function props() {
  return PropertiesService.getScriptProperties();
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function vapidKeys() {
  var stored = props().getProperty('VAPID_KEYS');
  if (stored) return JSON.parse(stored);
  var keys = WebPush.generateKeys();
  props().setProperty('VAPID_KEYS', JSON.stringify(keys));
  return keys;
}

function readJson(key, fallback) {
  var v = props().getProperty(key);
  return v ? JSON.parse(v) : fallback;
}

function userFor(token) {
  var tokens = readJson('TOKENS', {});
  return Object.prototype.hasOwnProperty.call(tokens, token) ? tokens[token] : null;
}

function doGet() {
  return json({ ok: true, vapidPublicKey: vapidKeys().publicKey });
}

function doPost(e) {
  var req = JSON.parse(e.postData.contents);
  // Tokens can't live in the (public) repo, so the first call after deploy sets them once.
  if (req.action === 'init') {
    if (props().getProperty('TOKENS')) return json({ ok: false, error: 'already initialised' });
    props().setProperty('TOKENS', JSON.stringify(req.tokens));
    props().setProperty('VAPID_SUBJECT', req.subject);
    return json({ ok: true, vapidPublicKey: vapidKeys().publicKey });
  }
  var user = userFor(req.token);
  if (!user) return json({ ok: false, error: 'bad token' });

  var appResult = handleAppAction(user, req);
  if (appResult) return json(appResult);

  if (req.action === 'subscribe') {
    if (!isPushEndpoint(req.subscription && req.subscription.endpoint)) return json({ ok: false, error: 'Okänd notistjänst' });
    var subs = readJson('SUBSCRIPTIONS', {});
    subs[req.subscription.endpoint] = { user: user, subscription: req.subscription, at: new Date().toISOString() };
    props().setProperty('SUBSCRIPTIONS', JSON.stringify(subs));
    return json({ ok: true, user: user });
  }

  if (req.action === 'inbox') {
    return json({ ok: true, message: takeMessage(user) });
  }

  if (req.action === 'testPush') {
    return json({ ok: true, results: pushTo(user, { title: 'Testnotis', body: req.text || 'Hej från Apps Script ' + new Date().toLocaleTimeString('sv-SE') }) });
  }

  if (req.action === 'delayedPush') {
    Utilities.sleep(Math.min(Number(req.seconds) || 30, 60) * 1000);
    return json({ ok: true, results: pushTo(user, { title: 'Bakgrundstest', body: 'Skickad ' + new Date().toLocaleTimeString('sv-SE') + ', efter att appen stängts' }) });
  }

  if (req.action === 'setGeminiKey') {
    if (user !== adminUser()) return json({ ok: false, error: 'only admin' });
    props().setProperty('GEMINI_KEY', req.key);
    return json({ ok: true, models: geminiModels() });
  }

  if (req.action === 'scanReceipt') {
    var scan = scanReceipt(req.image, req.mime || 'image/jpeg');
    if (scan.ok) {
      try {
        scan.receiptFile = saveReceiptImage(req.image, req.mime || 'image/jpeg');
      } catch (err) {
        scan.receiptError = err.message;
      }
    }
    return json(scan);
  }

  return json({ ok: false, error: 'unknown action' });
}

// Pushes carry no payload; each push makes the service worker fetch one message, so
// messages are queued per person and handed out oldest first.
var INBOX_MAX = 20;

function queueMessage(user, message) {
  var inbox = readJson('INBOX', {});
  var queue = Array.isArray(inbox[user]) ? inbox[user] : [];
  queue.push({ title: message.title, body: message.body, at: new Date().toISOString() });
  inbox[user] = queue.slice(-INBOX_MAX);
  props().setProperty('INBOX', JSON.stringify(inbox));
}

function takeMessage(user) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var inbox = readJson('INBOX', {});
    var queue = Array.isArray(inbox[user]) ? inbox[user] : [];
    var msg = queue.shift();
    inbox[user] = queue;
    props().setProperty('INBOX', JSON.stringify(inbox));
    return msg ? { title: msg.title, body: msg.body } : { title: 'Ekonomi', body: 'Något nytt finns i appen.' };
  } finally {
    lock.releaseLock();
  }
}

function pushTo(user, message) {
  queueMessage(user, message);

  var subs = readJson('SUBSCRIPTIONS', {});
  var subject = props().getProperty('VAPID_SUBJECT') || 'mailto:push@example.com';
  var results = [];
  Object.keys(subs).forEach(function (endpoint) {
    if (subs[endpoint].user !== user) return;
    var r = WebPush.send(subs[endpoint].subscription, vapidKeys(), subject, 86400);
    if (r.status === 404 || r.status === 410) delete subs[endpoint];
    results.push({ endpoint: endpoint.slice(0, 60), status: r.status, body: r.body.slice(0, 200) });
  });
  props().setProperty('SUBSCRIPTIONS', JSON.stringify(subs));
  return results;
}

// Run from the editor whenever oauthScopes change, so the owner grants every scope the
// web app needs (opening /exec does not ask again once the app has been authorized).
function authorize() {
  // With granular consent a scope skipped once is not asked for again; this asks for
  // every scope in the manifest that is still missing.
  if (ScriptApp.requireAllScopes) ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
  UrlFetchApp.fetch('https://www.google.com', { muteHttpExceptions: true });
  SpreadsheetApp.getActive().getName();
  ScriptApp.getProjectTriggers();
  receiptFolderId();
  Logger.log('ok');
}

// Run from the editor, or install as a time trigger, to test pushes with the app closed.
function sendTestPushToEveryone() {
  var tokens = readJson('TOKENS', {});
  var users = Object.keys(tokens).map(function (t) { return tokens[t]; });
  users.forEach(function (u) {
    Logger.log(u + ': ' + JSON.stringify(pushTo(u, { title: 'Påminnelse (test)', body: 'Skickad ' + new Date().toLocaleTimeString('sv-SE') + ' av en trigger' })));
  });
}
