# Delad ekonomi

A shared-economy PWA for two people. `app/` is the PWA (GitHub Pages), `backend/` the
Apps Script web app bound to the Google Sheet (pushed with clasp), `spikes/` the dev
test page and the local test harness.

## Changelog

`app/changelog.json` is shown in the app under Inställningar → Nyheter. Every change the
two users can notice (new feature, changed behaviour, fixed bug they could hit) gets an
entry in the same commit, newest first, with a new unique `id`.

Write it for someone non-technical, in Swedish, about what they can do or see, not how
it is built: no file, API, scope or framework names. Group by area (inkomster, kvitton,
swish, notiser, utseende), keep each item to one sentence, and leave out internal
changes such as refactors and tests.

## Tests

From `spikes/harness/`: `node test-backend.mjs`, and against a fresh local server
(`node server.mjs 8793 --app` with no `.app-*.json`) `node e2e-intro.mjs`,
`node e2e-app.mjs` and `node e2e-news.mjs`, restarting the server with empty data
between them.

## Privacy

The repo is public. No real names, tokens or receipts in code, tests, fixtures or
commit messages; people are the keys `p1`/`p2` and names live only in the sheet.
