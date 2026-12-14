# scent.sunn

scent.sunn — personal perfume formulation web app by SUNN.

Deployed as a **Cloudflare Worker with static assets** (Workers Builds, auto-deploy on push to `main`).

- `public/` — the app (`index.html`, icons, manifest). No build step.
- `src/worker.js` — serves `public/` and the `/api/state` sync endpoint
- `wrangler.jsonc` — Worker config

## Sync setup (once)
1. Storage & Databases → KV → create namespace `scent-sunn`, copy its ID
2. Add to `wrangler.jsonc`: `"kv_namespaces": [{ "binding": "SCENT", "id": "<id>" }]`
   (bindings added only in the dashboard are removed on the next `wrangler deploy`)
3. Worker → Settings → Variables and Secrets → add secret `SYNC_KEY`
4. Enter the same passphrase in the app on each device
