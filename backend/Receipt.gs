// Receipt reading with Gemini. Keys live in Script Properties (GEMINI_KEY).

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

// Receipt photos are kept in one Drive folder the script creates. DriveApp needs the
// full drive scope even to create a folder, so this talks to the Drive REST API with
// the script's own token, which only carries drive.file (files the app made itself).
var DRIVE = 'https://www.googleapis.com/drive/v3/files';
var DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id';

function driveFetch(url, opts) {
  opts = opts || {};
  opts.headers = opts.headers || {};
  opts.headers.Authorization = 'Bearer ' + ScriptApp.getOAuthToken();
  opts.muteHttpExceptions = true;
  var res = UrlFetchApp.fetch(url, opts);
  var code = res.getResponseCode();
  if (code < 200 || code >= 300) throw new Error('Drive ' + code + ': ' + res.getContentText().slice(0, 200));
  return res;
}

function receiptFolderId() {
  var id = props().getProperty('RECEIPT_FOLDER');
  if (id) return id;
  var res = driveFetch(DRIVE + '?fields=id', {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ name: 'Delad ekonomi – kvitton', mimeType: 'application/vnd.google-apps.folder' }),
  });
  id = JSON.parse(res.getContentText()).id;
  props().setProperty('RECEIPT_FOLDER', id);
  return id;
}

function saveReceiptImage(imageBase64, mime) {
  var name = 'kvitto-' + Utilities.formatDate(new Date(), 'Europe/Stockholm', 'yyyy-MM-dd') + '-' + Utilities.getUuid().slice(0, 8) + '.jpg';
  var boundary = 'kvitto' + Utilities.getUuid().replace(/-/g, '');
  var head = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
    JSON.stringify({ name: name, parents: [receiptFolderId()], mimeType: mime }) +
    '\r\n--' + boundary + '\r\nContent-Type: ' + mime + '\r\n\r\n';
  var tail = '\r\n--' + boundary + '--';
  var body = Utilities.newBlob(head).getBytes()
    .concat(Utilities.base64Decode(imageBase64))
    .concat(Utilities.newBlob(tail).getBytes());
  var res = driveFetch(DRIVE_UPLOAD, { method: 'post', contentType: 'multipart/related; boundary=' + boundary, payload: body });
  return JSON.parse(res.getContentText()).id;
}

function getReceiptImage(id) {
  var res = driveFetch(DRIVE + '/' + encodeURIComponent(id) + '?alt=media');
  var blob = res.getBlob();
  return { mime: blob.getContentType() || 'image/jpeg', data: Utilities.base64Encode(blob.getBytes()) };
}
