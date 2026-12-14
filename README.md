# scent.sunn

scent.sunn — personal perfume formulation web app by SUNN.

Deployed as a **Cloudflare Worker with static assets** (Workers Builds, auto-deploy on push to `main`).

- `public/` — the app (`index.html`, icons, manifest). No build step.
- `src/worker.js` — serves `public/` and the `/api/state` sync endpoint
- `wrangler.jsonc` — Worker config

## Accounts & sync
- Users and sessions live in KV (`SCENT`); passwords are PBKDF2-SHA256 hashed in the Worker.
- First visit with no users shows a one-time setup screen; confirm it with the `SYNC_KEY` secret to create the first admin.
- Admins manage users on the Users page. Each user's data syncs to `state:<username>`.
