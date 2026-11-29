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
  // Tokens can't live in the (public) repo, so the first call after deploy sets them once.
  if (req.action === 'init') {
    if (props().getProperty('TOKENS')) return json({ ok: false, error: 'already initialised' });
    props().setProperty('TOKENS', JSON.stringify(req.tokens));
    props().setProperty('VAPID_SUBJECT', req.subject);
    return json({ ok: true, vapidPublicKey: vapidKeys().publicKey });
  }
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

  if (req.action === 'setGeminiKey') {
    if (user !== (props().getProperty('ADMIN') || 'Alex')) return json({ ok: false, error: 'only admin' });
    props().setProperty('GEMINI_KEY', req.key);
    return json({ ok: true, models: geminiModels() });
  }

  if (req.action === 'scanReceipt') {
    return json(scanReceipt(req.image, req.mime || 'image/jpeg'));
  }

  return json({ ok: false, error: 'unknown action' });
}

// Flash-Lite first: Flash's free tier is small and when overloaded it can hang instead of
// answering 503, and UrlFetchApp has no timeout.
var RECEIPT_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];

// Gemini only transcribes and classifies lines; all arithmetic happens in the app.
var RECEIPT_PROMPT = [
  'Skriv av det här svenska kassakvittot rad för rad, uppifrån och ner. Räkna ingenting och slå inte ihop rader.',
  '- text: radens text exakt som den står.',
  '- amount: beloppet i radens beloppskolumn (högerkanten) som tal, med tecken som det står (-5,00 blir -5). Mellanslag och punkt mellan tusental tas bort: "1 249,00" blir 1249. Ett styckpris inne i texten ("2 st à 1 499,00") är inte amount. null om raden saknar belopp.',
  '- type:',
  '  vara: första raden för en ny köpt vara.',
  '  detalj: fortsättningsrad för varan ovanför: fler namnrader, storlek, artikel-/varunummer, antal/vikt, ordinarie pris, delsumma för varan.',
  '  rabatt: rabatt, kampanj, erbjudande, avdrag eller kupong som gäller varan ovanför.',
  '  kvittorabatt: rabatt som gäller hela köpet (t.ex. bonuscheck, medlemsrabatt på totalen).',
  '  pant: pant.',
  '  avrundning: öresavrundning.',
  '  total: att betala/totalt/summa.',
  '  annat: allt annat, t.ex. butiksinfo, rubriker, moms, betalsätt, kortinformation, bonus.',
  '- Om något är oläsligt: skriv det du ser och sätt uncertain till true.',
].join('\n');

var RECEIPT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    store: { type: 'STRING' },
    date: { type: 'STRING' },
    lines: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          text: { type: 'STRING' },
          amount: { type: 'NUMBER', nullable: true },
          type: { type: 'STRING', enum: ['vara', 'detalj', 'rabatt', 'kvittorabatt', 'pant', 'avrundning', 'total', 'annat'] },
          uncertain: { type: 'BOOLEAN' },
        },
        required: ['text', 'type', 'amount'],
      },
    },
  },
  required: ['lines'],
};

function geminiModels() {
  var res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
    headers: { 'x-goog-api-key': props().getProperty('GEMINI_KEY') },
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) return { error: res.getResponseCode() + ' ' + res.getContentText().slice(0, 300) };
  return JSON.parse(res.getContentText()).models
    .map(function (m) { return m.name.replace('models/', ''); })
    .filter(function (n) { return /flash/.test(n); });
}

function scanReceipt(imageBase64, mime) {
  var key = props().getProperty('GEMINI_KEY');
  if (!key) return { ok: false, error: 'Ingen Gemini-nyckel är inlagd' };
  var errors = [];
  for (var i = 0; i < RECEIPT_MODELS.length; i++) {
    var model = RECEIPT_MODELS[i];
    var t0 = Date.now();
    var res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-goog-api-key': key },
      payload: JSON.stringify({
        contents: [{ parts: [{ inline_data: { mime_type: mime, data: imageBase64 } }, { text: RECEIPT_PROMPT }] }],
        generationConfig: { responseMimeType: 'application/json', responseSchema: RECEIPT_SCHEMA, temperature: 0 },
      }),
      muteHttpExceptions: true,
    });
    var code = res.getResponseCode();
    if (code === 200) {
      var body = JSON.parse(res.getContentText());
      var text = body.candidates[0].content.parts.map(function (p) { return p.text || ''; }).join('');
      return { ok: true, model: model, ms: Date.now() - t0, receipt: JSON.parse(text) };
    }
    errors.push(model + ': ' + code + ' ' + res.getContentText().slice(0, 200));
    if (code === 400 || code === 401 || code === 403) break;
  }
  return { ok: false, error: errors.join(' | ') };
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

// Run once from the editor so the owner grants the UrlFetchApp scope the web app needs.
function authorize() {
  UrlFetchApp.fetch('https://www.google.com', { muteHttpExceptions: true });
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
