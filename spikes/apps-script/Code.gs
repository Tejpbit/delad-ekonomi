// Spike: web push from Apps Script to a PWA.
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
  var user = userFor(req.token);
  if (!user) return json({ ok: false, error: 'bad token' });

  if (req.action === 'subscribe') {
    var subs = readJson('SUBSCRIPTIONS', {});
    subs[req.subscription.endpoint] = { user: user, subscription: req.subscription, at: new Date().toISOString() };
    props().setProperty('SUBSCRIPTIONS', JSON.stringify(subs));
    return json({ ok: true, user: user });
  }

  if (req.action === 'inbox') {
    var inbox = readJson('INBOX', {});
    var msg = inbox[user] || { title: 'Ekonomi', body: 'Något nytt finns i appen.' };
    return json({ ok: true, message: msg });
  }

  if (req.action === 'testPush') {
    return json({ ok: true, results: pushTo(user, { title: 'Testnotis', body: req.text || 'Hej från Apps Script ' + new Date().toLocaleTimeString('sv-SE') }) });
  }

  if (req.action === 'delayedPush') {
    Utilities.sleep(Math.min(Number(req.seconds) || 30, 60) * 1000);
    return json({ ok: true, results: pushTo(user, { title: 'Bakgrundstest', body: 'Skickad ' + new Date().toLocaleTimeString('sv-SE') + ', efter att appen stängts' }) });
  }

  return json({ ok: false, error: 'unknown action' });
}

function pushTo(user, message) {
  var inbox = readJson('INBOX', {});
  inbox[user] = message;
  props().setProperty('INBOX', JSON.stringify(inbox));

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

// Run from the editor, or install as a time trigger, to test pushes with the app closed.
function sendTestPushToEveryone() {
  var tokens = readJson('TOKENS', {});
  var users = Object.keys(tokens).map(function (t) { return tokens[t]; });
  users.forEach(function (u) {
    Logger.log(u + ': ' + JSON.stringify(pushTo(u, { title: 'Påminnelse (test)', body: 'Skickad ' + new Date().toLocaleTimeString('sv-SE') + ' av en trigger' })));
  });
}
