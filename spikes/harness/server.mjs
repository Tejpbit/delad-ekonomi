// Local stand-in for the Apps Script web app (/exec) plus a static server for the PWA.
// Usage: node server.mjs [port]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createAppsScript } from './appsscript-shim.mjs';

const root = path.join(import.meta.dirname, '..');
const port = Number(process.argv[2] || 8787);
const propsFile = path.join(import.meta.dirname, '.props.json');
if (!fs.existsSync(propsFile)) {
  fs.writeFileSync(propsFile, JSON.stringify({ TOKENS: JSON.stringify({ 'test-token-a': 'Alex', 'test-token-b': 'Partner' }) }));
}
const gas = createAppsScript({ dir: path.join(root, 'apps-script'), propsFile });

const types = { '.html': 'text/html', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.json': 'application/json' };

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/exec') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      try {
        const out = req.method === 'POST' ? gas.ctx.doPost({ postData: { contents: body } }) : gas.ctx.doGet({});
        res.setHeader('Content-Type', 'application/json');
        res.end(out.getContent());
        console.log(req.method, '/exec', body.slice(0, 120).replace(/"token":"[^"]*"/, '"token":"…"'), '→', out.getContent().slice(0, 300));
      } catch (e) {
        res.statusCode = 500;
        res.end(String(e.stack));
        console.error(e);
      }
    });
    return;
  }
  if (url.pathname === '/qr') {
    const info = path.join(import.meta.dirname, '.qr.json');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (!fs.existsSync(info)) return res.end('<meta http-equiv="refresh" content="2"><p style="font:20px system-ui">Startar tunnel…</p>');
    const q = JSON.parse(fs.readFileSync(info, 'utf8'));
    return res.end(`<!doctype html><meta charset="utf-8"><title>Skanna med iPhone</title>
<body style="font:18px system-ui;margin:24px;display:flex;gap:40px;flex-wrap:wrap">
${Object.entries(q.codes).map(([who, img]) => `<div><h2>${who}</h2><img src="${img}" width="320"></div>`).join('')}
<p style="flex-basis:100%;color:#666">${q.url}</p></body>`);
  }
  if (url.pathname === '/delayed-push' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const { token, seconds } = JSON.parse(body);
      const user = gas.ctx.userFor(token);
      if (!user) return res.end('{"ok":false}');
      setTimeout(() => {
        const r = gas.ctx.pushTo(user, { title: 'Bakgrundstest', body: `Skickad ${seconds} s efter knapptrycket` });
        console.log('delayed push', user, JSON.stringify(r));
      }, seconds * 1000);
      res.end('{"ok":true}');
    });
    return;
  }
  if (url.pathname === '/sample' && req.method === 'POST') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const s = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const dir = path.join(import.meta.dirname, 'samples');
      fs.mkdirSync(dir, { recursive: true });
      const name = new Date().toISOString().replace(/[:.]/g, '-');
      fs.writeFileSync(path.join(dir, name + '.jpg'), Buffer.from(s.image.split(',')[1], 'base64'));
      delete s.image;
      fs.writeFileSync(path.join(dir, name + '.json'), JSON.stringify(s, null, 2));
      console.log('OCR sample saved', name, `${s.secs}s conf ${s.confidence}`, s.parsed.items.length, 'items');
      res.end('{}');
    });
    return;
  }
  const file = path.join(root, 'pwa', url.pathname === '/' ? 'index.html' : url.pathname);
  if (!file.startsWith(path.join(root, 'pwa')) || !fs.existsSync(file)) {
    res.statusCode = 404;
    return res.end('not found');
  }
  res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store');
  fs.createReadStream(file).pipe(res);
}).listen(port, () => console.log(`http://localhost:${port}`));
