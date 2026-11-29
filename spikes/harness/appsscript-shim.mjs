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

export function createAppsScript({ dir, propsFile }) {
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
    newBlob: (s) => ({ getBytes: () => toBytes(Buffer.from(s, 'utf8')) }),
    getUuid: () => crypto.randomUUID(),
  };

  const UrlFetchApp = {
    fetch(url, opts = {}) {
      fetches.push({ url, opts });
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
    BigInt,
    console,
  });

  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.gs')).sort().reverse()) {
    vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), context, { filename: f });
  }
  return { ctx: context, store, logs, fetches };
}
