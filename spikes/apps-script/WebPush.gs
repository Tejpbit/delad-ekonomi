// Web Push (VAPID, RFC 8292) for Apps Script, which has no ECDSA/P-256.
// P-256 arithmetic on BigInt; nonces are deterministic (RFC 6979) because
// Apps Script has no secure RNG for ECDSA nonces.
// Pushes are sent without payload, so no RFC 8291 encryption is needed:
// the service worker fetches the content itself.

// The Apps Script parser rejects BigInt literals (3n), so constants are built with BigInt().
var ZERO = BigInt(0), ONE = BigInt(1), TWO = BigInt(2), THREE = BigInt(3);

var P256 = (function () {
  var p = BigInt('0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff');
  var a = p - THREE;
  var n = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
  var G = {
    x: BigInt('0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296'),
    y: BigInt('0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5'),
  };

  function mod(v, m) {
    var r = v % m;
    return r < ZERO ? r + m : r;
  }

  function inv(v, m) {
    var lo = ONE, hi = ZERO, low = mod(v, m), high = m;
    while (low > ONE) {
      var q = high / low;
      var nm = hi - lo * q, nw = high - low * q;
      hi = lo; high = low; lo = nm; low = nw;
    }
    return mod(lo, m);
  }

  function add(P, Q) {
    if (P === null) return Q;
    if (Q === null) return P;
    var l;
    if (P.x === Q.x) {
      if (mod(P.y + Q.y, p) === ZERO) return null;
      l = mod((THREE * P.x * P.x + a) * inv(TWO * P.y, p), p);
    } else {
      l = mod((Q.y - P.y) * inv(Q.x - P.x, p), p);
    }
    var x = mod(l * l - P.x - Q.x, p);
    return { x: x, y: mod(l * (P.x - x) - P.y, p) };
  }

  function mul(k, P) {
    var R = null, Q = P;
    while (k > ZERO) {
      if ((k & ONE) === ONE) R = add(R, Q);
      Q = add(Q, Q);
      k = k >> ONE;
    }
    return R;
  }

  return { p: p, n: n, G: G, mod: mod, inv: inv, mul: mul };
})();

var WebPush = (function () {
  function unsigned(bytes) {
    return bytes.map(function (b) { return b & 0xff; });
  }

  function signed(bytes) {
    return bytes.map(function (b) { return b > 127 ? b - 256 : b; });
  }

  function sha256(bytes) {
    return unsigned(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, signed(bytes)));
  }

  function hmac(key, msg) {
    return unsigned(Utilities.computeHmacSha256Signature(signed(msg), signed(key)));
  }

  function utf8(str) {
    return unsigned(Utilities.newBlob(str).getBytes());
  }

  function b64url(bytes) {
    return Utilities.base64EncodeWebSafe(signed(bytes)).replace(/=+$/, '');
  }

  function b64urlDecode(str) {
    return unsigned(Utilities.base64DecodeWebSafe(str));
  }

  function toInt(bytes) {
    var hex = bytes.map(function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join('');
    return BigInt('0x' + (hex || '0'));
  }

  function toBytes(v, len) {
    var hex = v.toString(16);
    while (hex.length < len * 2) hex = '0' + hex;
    var out = [];
    for (var i = 0; i < len; i++) out.push(parseInt(hex.substr(i * 2, 2), 16));
    return out;
  }

  function publicKeyBytes(d) {
    var Q = P256.mul(d, P256.G);
    return [4].concat(toBytes(Q.x, 32), toBytes(Q.y, 32));
  }

  // RFC 6979 section 3.2 with HMAC-SHA256, qlen = hlen = 256.
  function sign(d, msgBytes) {
    var n = P256.n;
    var h = sha256(msgBytes);
    var z = toInt(h);
    var x = toBytes(d, 32);
    var h1 = toBytes(P256.mod(z, n), 32);
    var V = new Array(32).fill(1);
    var K = new Array(32).fill(0);
    K = hmac(K, V.concat([0], x, h1));
    V = hmac(K, V);
    K = hmac(K, V.concat([1], x, h1));
    V = hmac(K, V);
    for (;;) {
      V = hmac(K, V);
      var k = toInt(V);
      if (k >= ONE && k < n) {
        var r = P256.mod(P256.mul(k, P256.G).x, n);
        if (r !== ZERO) {
          var s = P256.mod(P256.inv(k, n) * (z + r * d), n);
          if (s !== ZERO) return toBytes(r, 32).concat(toBytes(s, 32));
        }
      }
      K = hmac(K, V.concat([0]));
      V = hmac(K, V);
    }
  }

  function generateKeys() {
    var seed = '';
    for (var i = 0; i < 8; i++) seed += Utilities.getUuid();
    var d = P256.mod(toInt(sha256(utf8(seed))), P256.n - ONE) + ONE;
    return { privateKey: b64url(toBytes(d, 32)), publicKey: b64url(publicKeyBytes(d)) };
  }

  function vapidJwt(privateKey, audience, subject, nowSeconds) {
    var d = toInt(b64urlDecode(privateKey));
    var header = b64url(utf8(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
    var claims = b64url(utf8(JSON.stringify({
      aud: audience,
      exp: nowSeconds + 12 * 3600,
      sub: subject,
    })));
    var unsignedToken = header + '.' + claims;
    return unsignedToken + '.' + b64url(sign(d, utf8(unsignedToken)));
  }

  // Returns the push service's HTTP status: 201 = accepted,
  // 404/410 = subscription gone (drop it), anything else = error.
  function send(subscription, keys, subject, ttlSeconds) {
    var audience = subscription.endpoint.match(/^https:\/\/[^/]+/)[0];
    var jwt = vapidJwt(keys.privateKey, audience, subject, Math.floor(Date.now() / 1000));
    var res = UrlFetchApp.fetch(subscription.endpoint, {
      method: 'post',
      headers: {
        TTL: String(ttlSeconds || 86400),
        Urgency: 'high',
        Authorization: 'vapid t=' + jwt + ', k=' + keys.publicKey,
      },
      payload: '',
      muteHttpExceptions: true,
    });
    return { status: res.getResponseCode(), body: res.getContentText() };
  }

  return {
    generateKeys: generateKeys,
    vapidJwt: vapidJwt,
    send: send,
    _sign: sign,
    _toInt: toInt,
    _b64urlDecode: b64urlDecode,
  };
})();
