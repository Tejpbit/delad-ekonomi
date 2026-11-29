// Checks WebPush.gs against Node's crypto: key pairs, ES256 signatures, VAPID JWTs.
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createAppsScript } from './appsscript-shim.mjs';

const dir = path.join(import.meta.dirname, '..', '..', 'backend');
const { ctx } = createAppsScript({ dir });
const WebPush = ctx.WebPush;

const b64u = (b) => Buffer.from(b).toString('base64url');

function nodeKeyFromVapid({ privateKey, publicKey }) {
  const pub = Buffer.from(publicKey, 'base64url');
  assert.equal(pub.length, 65);
  assert.equal(pub[0], 4);
  return {
    pubKey: crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33)) } }),
    privKey: crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33)), d: privateKey } }),
  };
}

let t0 = Date.now();
const keys = WebPush.generateKeys();
console.log(`generateKeys: ${Date.now() - t0} ms`);

// Node rejects a JWK whose public point does not match d, so this checks the scalar multiplication.
const { pubKey, privKey } = nodeKeyFromVapid(keys);
const derivedPub = crypto.createPublicKey(privKey).export({ format: 'jwk' });
assert.equal(derivedPub.x, pubKey.export({ format: 'jwk' }).x);
assert.equal(derivedPub.y, pubKey.export({ format: 'jwk' }).y);
console.log('public key matches private key (Node derivation)');

for (let i = 0; i < 20; i++) {
  const msg = `meddelande ${i} åäö ${crypto.randomUUID()}`;
  t0 = Date.now();
  const sig = Buffer.from(WebPush._sign(WebPush._toInt(WebPush._b64urlDecode(keys.privateKey)), Array.from(Buffer.from(msg))));
  const ms = Date.now() - t0;
  assert.ok(crypto.verify('sha256', Buffer.from(msg), { key: pubKey, dsaEncoding: 'ieee-p1363' }, sig), `signature ${i} invalid`);
  if (i === 0) console.log(`sign: ${ms} ms`);
}
console.log('20 signatures verified by Node');

// RFC 6979 A.2.5 test vector (P-256, SHA-256, message "sample").
const d = BigInt('0xC9AFA9D845BA75166B5C215767B1D6934E50C3DB36E89B127B8A622B120F6721');
const sig = Buffer.from(WebPush._sign(d, Array.from(Buffer.from('sample'))));
assert.equal(sig.subarray(0, 32).toString('hex').toUpperCase(), 'EFD48B2AACB6A8FD1140DD9CD45E81D69D2C877B56AAF991C34D0EA84EAF3716');
assert.equal(sig.subarray(32).toString('hex').toUpperCase(), 'F7CB1C942D657C41D436C7A1B6E29F65F3E900DBB9AFF4064DC4AB2F843ACDA8');
console.log('RFC 6979 test vector matches');

const jwt = WebPush.vapidJwt(keys.privateKey, 'https://fcm.googleapis.com', 'mailto:push@example.com', 1_800_000_000);
const [h, c, s] = jwt.split('.');
assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { typ: 'JWT', alg: 'ES256' });
assert.equal(JSON.parse(Buffer.from(c, 'base64url')).aud, 'https://fcm.googleapis.com');
assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${c}`), { key: pubKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
console.log('VAPID JWT verified by Node');
console.log('ALL OK');
