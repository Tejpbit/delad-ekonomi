#!/bin/bash
# Serves the spike on $PORT, opens a public HTTPS tunnel for the phone and writes QR codes to /qr.
cd "$(dirname "$0")"
PORT=${PORT:-8791}
rm -f .qr.json
node server.mjs "$PORT" > server.log 2>&1 &
SRV=$!
cloudflared tunnel --no-autoupdate --url "http://localhost:$PORT" > tunnel.log 2>&1 &
TUN=$!
trap 'kill $SRV $TUN 2>/dev/null' EXIT INT TERM
for _ in $(seq 60); do
  URL=$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' tunnel.log | head -1)
  [ -n "$URL" ] && break
  sleep 1
done
node -e '
const qr = require("qrcode"), fs = require("fs");
const [a, b] = fs.readFileSync(".tokens", "utf8").trim().split("\n");
const url = process.argv[1];
Promise.all([a, b].map((t) => qr.toDataURL(url + "/#token=" + t, { width: 420, margin: 2 })))
  .then(([qa, qb]) => fs.writeFileSync(".qr.json", JSON.stringify({ url, codes: { "Person 1": qa, "Person 2": qb } })));
' "$URL"
wait $SRV
