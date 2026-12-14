# scent.sunn

scent.sunn — personal perfume formulation web app by SUNN.

- `index.html` — the whole app (no build step)
- `functions/api/state.js` — Cloudflare Pages Function for cross-device sync
- `icons/`, `manifest.webmanifest` — favicon and home-screen icons

## Cloudflare Pages

Build: Framework preset **None**, build command empty, output directory `/`.

Sync setup (once):
1. Storage & Databases → KV → create namespace `scent-sunn`
2. Pages project → Settings → Bindings → add KV namespace, variable name `SCENT`
3. Settings → Variables and Secrets → add secret `SYNC_KEY` (your passphrase)
4. Retry the latest deployment, then enter the same passphrase in the app on each device
