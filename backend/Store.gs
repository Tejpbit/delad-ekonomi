// The Google Sheet is the database: one row per entry in "Poster", every change in
// "Logg", and key/value settings in "Inställningar". All cells are plain text so Sheets
// never turns "2026-11" into a date; amounts are written in kronor ("342.50").
var Store = (function () {
  var ENTRY_SHEET = 'Poster';
  var LOG_SHEET = 'Logg';
  var SETTINGS_SHEET = 'Inställningar';

  // [internal key, column header, kind]
  var COLUMNS = [
    ['id', 'id', 'int'],
    ['type', 'typ', 'text'],
    ['person', 'person', 'text'],
    ['date', 'datum', 'text'],
    ['month', 'månad', 'text'],
    ['amount', 'belopp', 'money'],
    ['forecast', 'prognos', 'money'],
    ['store', 'butik', 'text'],
    ['note', 'beskrivning', 'text'],
    ['items', 'varor', 'json'],
    ['from', 'från', 'text'],
    ['to', 'till', 'text'],
    ['createdAt', 'skapad', 'text'],
    ['createdBy', 'skapad av', 'text'],
    ['changedAt', 'ändrad', 'text'],
    ['changedBy', 'ändrad av', 'text'],
    ['deleted', 'borttagen', 'text'],
    ['endMonth', 'slutmånad', 'text'],
    ['receipt', 'kvittobild', 'text'],
  ];
  var LOG_COLUMNS = ['tid', 'person', 'handling', 'id', 'före', 'efter'];

  function sheet(name, headers) {
    var ss = SpreadsheetApp.getActive();
    var sh = ss.getSheetByName(name);
    if (!sh) {
      sh = ss.insertSheet(name);
      sh.getRange(1, 1, 1000, headers.length).setNumberFormat('@');
      sh.getRange(1, 1, 1, headers.length).setValues([headers]);
      sh.setFrozenRows(1);
    }
    return sh;
  }

  // Columns are only ever appended, so an older sheet just needs the new headers.
  function entrySheet() {
    var headers = COLUMNS.map(function (c) { return c[1]; });
    var sh = sheet(ENTRY_SHEET, headers);
    var current = sh.getRange(1, 1, 1, headers.length).getValues()[0];
    if (current.join('|') !== headers.join('|')) {
      sh.getRange(1, 1, 1000, headers.length).setNumberFormat('@');
      sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    }
    return sh;
  }

  function toCell(kind, v) {
    if (v === null || v === undefined || v === '') return '';
    if (kind === 'money') return (v / 100).toFixed(2);
    if (kind === 'json') return JSON.stringify(v);
    return String(v);
  }

  function fromCell(kind, v) {
    var s = v === null || v === undefined ? '' : String(v).trim();
    if (kind === 'int') return s === '' ? null : parseInt(s, 10);
    if (kind === 'money') {
      if (s === '') return null;
      var n = Number(s.replace(/\s/g, '').replace(',', '.'));
      return isFinite(n) ? Math.round(n * 100) : null;
    }
    if (kind === 'json') {
      if (s === '') return null;
      try { return JSON.parse(s); } catch (e) { return null; }
    }
    return s;
  }

  function readRows(sh, width) {
    var last = sh.getLastRow();
    if (last < 2) return [];
    return sh.getRange(2, 1, last - 1, width).getValues();
  }

  function entries() {
    return readRows(entrySheet(), COLUMNS.length)
      .map(function (row, i) {
        var e = { row: i + 2 };
        COLUMNS.forEach(function (c, j) { e[c[0]] = fromCell(c[2], row[j]); });
        return e;
      })
      .filter(function (e) { return e.id !== null; });
  }

  function writeEntry(e) {
    var sh = entrySheet();
    var values = COLUMNS.map(function (c) { return toCell(c[2], e[c[0]]); });
    var row = e.row || sh.getLastRow() + 1;
    sh.getRange(row, 1, 1, COLUMNS.length).setNumberFormat('@').setValues([values]);
    e.row = row;
    return e;
  }

  function nextId() {
    var max = 0;
    entries().forEach(function (e) { if (e.id > max) max = e.id; });
    return max + 1;
  }

  function strip(e) {
    if (!e) return null;
    var out = {};
    Object.keys(e).forEach(function (k) { if (k !== 'row') out[k] = e[k]; });
    return out;
  }

  function log(person, action, id, before, after) {
    var sh = sheet(LOG_SHEET, LOG_COLUMNS);
    sh.getRange(sh.getLastRow() + 1, 1, 1, LOG_COLUMNS.length).setNumberFormat('@').setValues([[
      new Date().toISOString(), person, action, id === null ? '' : String(id),
      before ? JSON.stringify(strip(before)) : '', after ? JSON.stringify(strip(after)) : '',
    ]]);
  }

  function recentLog(n) {
    var rows = readRows(sheet(LOG_SHEET, LOG_COLUMNS), LOG_COLUMNS.length);
    return rows.slice(-n).reverse().map(function (r) {
      return { at: String(r[0]), person: String(r[1]), action: String(r[2]), id: r[3] === '' ? null : Number(r[3]) };
    });
  }

  function settings() {
    var out = {};
    readRows(sheet(SETTINGS_SHEET, ['nyckel', 'värde']), 2).forEach(function (r) {
      if (String(r[0]) !== '') out[String(r[0])] = String(r[1]);
    });
    return out;
  }

  function setSetting(key, value) {
    var sh = sheet(SETTINGS_SHEET, ['nyckel', 'värde']);
    var rows = readRows(sh, 2);
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i][0]) === key) {
        sh.getRange(i + 2, 2).setNumberFormat('@').setValue(String(value));
        return;
      }
    }
    sh.getRange(rows.length + 2, 1, 1, 2).setNumberFormat('@').setValues([[key, String(value)]]);
  }

  return {
    entries: entries,
    writeEntry: writeEntry,
    nextId: nextId,
    strip: strip,
    log: log,
    recentLog: recentLog,
    settings: settings,
    setSetting: setSetting,
  };
})();
