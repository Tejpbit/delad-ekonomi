// Loads the .gs files into a Node vm with stand-ins for the Apps Script services
// they use. Byte arrays follow Apps Script's Java byte semantics (signed, -128..127).
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

function toBuf(bytes) {
  if (typeof bytes === 'string') return Buffer.from(bytes, 'utf8');
  for (const b of bytes) {
    if (!Number.isInteger(b) || b < -128 || b > 127) throw new Error(`Cannot convert ${b} to byte`);
  }
  return Buffer.from(bytes.map((b) => b & 0xff));
}

function toBytes(buf) {
  return Array.from(buf, (b) => (b > 127 ? b - 256 : b));
}

// In-memory stand-in for the parts of SpreadsheetApp the backend uses. Cells are strings,
// like the text-formatted sheets the backend creates.
function createSpreadsheet(sheetsFile) {
  const data = sheetsFile && fs.existsSync(sheetsFile) ? JSON.parse(fs.readFileSync(sheetsFile, 'utf8')) : {};
  const save = () => sheetsFile && fs.writeFileSync(sheetsFile, JSON.stringify(data, null, 1));
  function sheet(name) {
    const rows = () => data[name];
    const range = (r, c, nr = 1, nc = 1) => ({
      setNumberFormat() { return this; },
      getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (rows()[r - 1 + i] || [])[c - 1 + j] ?? '')),
      setValues(vals) {
        if (vals.length !== nr || vals.some((row) => row.length !== nc)) throw new Error('setValues: dimensions do not match range');
        vals.forEach((row, i) => {
          const target = (rows()[r - 1 + i] ||= []);
          row.forEach((v, j) => { target[c - 1 + j] = v === null || v === undefined ? '' : String(v); });
        });
        for (let i = 0; i < rows().length; i++) rows()[i] ||= [];
        save();
        return this;
      },
      setValue(v) { return this.setValues([[v]]); },
    });
    return {
      getName: () => name,
      getRange: range,
      getLastRow: () => {
        for (let i = rows().length - 1; i >= 0; i--) if ((rows()[i] || []).some((v) => v !== '')) return i + 1;
        return 0;
      },
      setFrozenRows() {},
    };
  }
  const ss = {
    getSheetByName: (name) => (name in data ? sheet(name) : null),
    insertSheet: (name) => { data[name] = []; save(); return sheet(name); },
  };
  return { SpreadsheetApp: { getActive: () => ss }, data };
}

export function createAppsScript({ dir, propsFile, sheetsFile, fetchStub, now }) {
  const store = propsFile && fs.existsSync(propsFile) ? JSON.parse(fs.readFileSync(propsFile, 'utf8')) : {};
  const save = () => propsFile && fs.writeFileSync(propsFile, JSON.stringify(store, null, 2));
  const logs = [];
  const fetches = [];

  const Utilities = {
    DigestAlgorithm: { SHA_256: 'sha256' },
    computeDigest: (alg, value) => toBytes(crypto.createHash(alg).update(toBuf(value)).digest()),
    computeHmacSha256Signature: (value, key) => toBytes(crypto.createHmac('sha256', toBuf(key)).update(toBuf(value)).digest()),
    base64EncodeWebSafe: (data) => toBuf(data).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
    base64DecodeWebSafe: (s) => toBytes(Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')),
    newBlob: (data, mime = 'text/plain', name = '') => {
      const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : toBuf(data);
      return { getBytes: () => toBytes(buf), getContentType: () => mime, getName: () => name, _buf: buf };
    },
    base64Decode: (s) => toBytes(Buffer.from(s, 'base64')),
    base64Encode: (data) => toBuf(data).toString('base64'),
    getUuid: () => crypto.randomUUID(),
    sleep: () => {},
    formatDate: (d, tz, fmt) => {
      const date = now ? now() : d;
      const parts = Object.fromEntries(new Intl.DateTimeFormat('sv-SE', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date).map((x) => [x.type, x.value]));
      if (fmt !== 'yyyy-MM-dd') throw new Error('formatDate shim only supports yyyy-MM-dd');
      return `${parts.year}-${parts.month}-${parts.day}`;
    },
  };

  const UrlFetchApp = {
    fetch(url, opts = {}) {
      fetches.push({ url, opts });
      if (fetchStub) {
        const r = fetchStub(url, opts);
        const buf = Buffer.isBuffer(r.body) ? r.body : Buffer.from(r.body ?? '', 'utf8');
        return {
          getResponseCode: () => r.status,
          getContentText: () => buf.toString('utf8'),
          getBlob: () => Utilities.newBlob(toBytes(buf), r.contentType || 'application/octet-stream'),
        };
      }
      const out = path.join(fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'uf-')), 'body');
      const args = ['-sS', '--http1.1', '-o', out, '-w', '%{http_code}', '-X', (opts.method || 'get').toUpperCase()];
      for (const [k, v] of Object.entries(opts.headers || {})) args.push('-H', `${k}: ${v}`);
      if (opts.payload !== undefined) args.push('--data-binary', String(opts.payload));
      args.push(url);
      const code = Number(execFileSync('curl', args, { encoding: 'utf8' }));
      const body = fs.readFileSync(out, 'utf8');
      return { getResponseCode: () => code, getContentText: () => body };
    },
  };

  const scriptProps = {
    getProperty: (k) => (k in store ? store[k] : null),
    setProperty: (k, v) => { store[k] = String(v); save(); },
    deleteProperty: (k) => { delete store[k]; save(); },
  };
  const sheets = createSpreadsheet(sheetsFile);
  const driveFiles = new Map();
  const makeFolder = (id, name) => ({
    getId: () => id,
    getName: () => name,
    createFile(blob) {
      const fid = 'file' + crypto.randomBytes(12).toString('hex');
      driveFiles.set(fid, { blob, folder: id });
      return { getId: () => fid, getName: () => blob.getName() };
    },
  });
  const folders = new Map();
  const DriveApp = {
    createFolder(name) { const id = 'folder' + crypto.randomBytes(8).toString('hex'); const f = makeFolder(id, name); folders.set(id, f); return f; },
    getFolderById(id) { if (!folders.has(id)) throw new Error('No item with the given ID could be found'); return folders.get(id); },
    getFileById(id) {
      const f = driveFiles.get(id);
      if (!f) throw new Error('No item with the given ID could be found');
      return { getBlob: () => f.blob, getId: () => id };
    },
  };
  const triggers = [];
  const trigger = (fn) => ({ getHandlerFunction: () => fn });
  const builder = (fn) => {
    const b = { timeBased: () => b, everyDays: () => b, atHour: () => b, inTimezone: () => b, create: () => { triggers.push(trigger(fn)); return b; } };
    return b;
  };

  const context = vm.createContext({
    Utilities,
    UrlFetchApp,
    PropertiesService: { getScriptProperties: () => scriptProps },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({ text, setMimeType() { return this; }, getContent() { return this.text; } }),
    },
    Logger: { log: (m) => logs.push(m) },
    SpreadsheetApp: sheets.SpreadsheetApp,
    DriveApp,
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ScriptApp: {
      getOAuthToken: () => 'fake-oauth-token',
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => triggers.splice(triggers.indexOf(t), 1),
      newTrigger: builder,
    },
    Date: now ? class extends Date { constructor(...a) { if (a.length) super(...a); else super(now()); } static now() { return now().getTime(); } } : Date,
    BigInt,
    console,
  });

  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.gs')).sort().reverse()) {
    vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), context, { filename: f });
  }
  return { ctx: context, store, logs, fetches, sheets: sheets.data, triggers, driveFiles };
}

// Minimal stand-in for the Drive v3 REST calls the backend makes (create folder,
// multipart upload, download with alt=media). Returns a fetchStub-style handler or null.
export function createFakeDrive() {
  const files = new Map();
  let n = 0;
  const handle = (url, opts = {}) => {
    if (!url.startsWith('https://www.googleapis.com/')) return null;
    if (!String(opts.headers?.Authorization || '').startsWith('Bearer ')) return { status: 401, body: '{}' };
    if (url.startsWith('https://www.googleapis.com/drive/v3/files?') && opts.method === 'post') {
      const id = 'folder' + String(++n).padStart(4, '0') + crypto.randomBytes(10).toString('hex');
      files.set(id, { meta: JSON.parse(opts.payload) });
      return { status: 200, body: JSON.stringify({ id }) };
    }
    if (url.startsWith('https://www.googleapis.com/upload/drive/v3/files')) {
      const buf = Buffer.from(opts.payload.map((b) => b & 0xff));
      const boundary = /boundary=(\S+)/.exec(opts.contentType)[1];
      const parts = buf.toString('latin1').split('--' + boundary);
      const metaPart = parts[1];
      const mediaPart = parts[2];
      const meta = JSON.parse(metaPart.slice(metaPart.indexOf('\r\n\r\n') + 4).trim());
      const media = Buffer.from(mediaPart.slice(mediaPart.indexOf('\r\n\r\n') + 4, -2), 'latin1');
      if (!files.has(meta.parents[0])) return { status: 404, body: '{}' };
      const id = 'file' + String(++n).padStart(4, '0') + crypto.randomBytes(10).toString('hex');
      files.set(id, { meta, media });
      return { status: 200, body: JSON.stringify({ id }) };
    }
    const m = /drive\/v3\/files\/([^?]+)\?alt=media/.exec(url);
    if (m) {
      const f = files.get(decodeURIComponent(m[1]));
      return f?.media ? { status: 200, body: f.media, contentType: f.meta.mimeType } : { status: 404, body: '{}' };
    }
    return { status: 400, body: '{}' };
  };
  return { files, handle };
}
