#!/bin/bash
# Stores a Gemini API key in the Apps Script's Script Properties without echoing it.
set -euo pipefail
cd "$(dirname "$0")/.."
read -rsp "Klistra in Gemini-nyckeln (syns inte): " GEMINI_KEY
echo
API=$(sed -E "s/.*'(.*)'.*/\1/" spikes/pwa/config.js)
GEMINI_KEY="$GEMINI_KEY" node -e '
const t = require("./.secrets/tokens.json");
const token = Object.keys(t).find((k) => t[k] === "Alex");
process.stdout.write(JSON.stringify({ action: "setGeminiKey", token, key: process.env.GEMINI_KEY }));
' | curl -sL -H "Content-Type: text/plain" --data-binary @- "$API"
echo
