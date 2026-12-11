# Web frontend on Cloudflare Workers (OpenNext)

`web-frontend/` (Next.js 16.5, React 19) deploys to Cloudflare Workers through the
[`@opennextjs/cloudflare`](https://opennext.js.org/cloudflare) adapter (DEC-347). The backend stays on the VPS
(`docs/operations/VPS_DEPLOYMENT.md`); the Worker forwards `/api/v1/*` to it.

## Why the upgrade

`@opennextjs/cloudflare@1.20.x` only accepts `next >=15.5.29 <16 || >=16.4.5`. Next 14.2.35 was rejected at build time.
Do not use `--dangerouslyUseUnsupportedNextVersion`.

## Files

| File | Purpose |
| --- | --- |
| `web-frontend/wrangler.jsonc` | Worker name `web-frontend` (must equal the dashboard Worker), `nodejs_compat`, static assets binding `ASSETS`. No `WORKER_SELF_REFERENCE` binding: it is only needed for ISR revalidation queues, and a self-binding to a not-yet-existing Worker fails the first deploy (code 10143). |
| `web-frontend/open-next.config.ts` | Read-only static-assets incremental cache (the app has no ISR/revalidation, so no R2/KV is needed). |
| `web-frontend/public/_headers` | `Cache-Control: immutable` for `/_next/static/*`. |
| `web-frontend/package.json` | `cf:build`, `cf:preview`, `cf:deploy`, `cf:upload`, `cf:typegen` scripts; `engines.node >=20.9.0`. |

`cf:build` runs `opennextjs-cloudflare build` and then `populateCache local`, which copies the prerendered pages into
`.open-next/assets/cdn-cgi/_next_cache`. Without that step every static page request logs
`StaticAssetsIncrementalCache: Failed to set to read-only cache` and pages are re-rendered. `opennextjs-cloudflare deploy`
runs the same step itself.

## Cloudflare Workers Builds (Git integration) settings

- **Root directory**: `web-frontend` in the monorepo; empty (repo root) in the standalone `beastzmartin/web-frontend` repo
- **Build command**: `npm run build` (or `npm run cf:build`). `scripts/build.mjs` runs `opennextjs-cloudflare build` when
  `WORKERS_CI=1` (set by Workers Builds) and a plain `next build` everywhere else; OpenNext calls `npx next build`
  through `buildCommand` in `open-next.config.ts`, so it does not loop. A plain `next build` on Cloudflare fails the
  deploy step with `Could not find compiled Open Next config`.
- **Deploy command**: `npx wrangler deploy` (Wrangler detects OpenNext and runs `opennextjs-cloudflare deploy`, which also populates the cache)
- **Non-production branch deploy command**: `npx wrangler versions upload`
- **Node**: 20.9 or newer (set `NODE_VERSION=22` as a build variable if the image default is older).
- **Worker name** in the dashboard must equal `name` in `wrangler.jsonc` (`web-frontend`); Workers Builds overrides a mismatched name.

### Build variables (baked in at `next build`, set them under *Build → Variables and secrets*)

| Variable | Production value |
| --- | --- |
| `API_PROXY_TARGET` | Backend origin, e.g. `https://backend.intellix.bot` (no trailing slash) |
| `NEXT_PUBLIC_API_BASE_URL` | `/api/v1` |
| `NEXT_PUBLIC_API_URL` | `/api/v1` |
| `NEXT_PUBLIC_WS_URL` | Backend Socket.IO namespace, e.g. `https://backend.intellix.bot/realtime`. Required: with a relative `NEXT_PUBLIC_API_BASE_URL` the client otherwise falls back to `localhost:4000`. Copy the value used on Vercel. |

These are build-time values: setting them only as Worker runtime variables has no effect.

## Backend changes needed before cut-over

- The Worker is served on `https://dash.intellix.bot` (owner decision 2026-12-11). That origin is already in
  `CORS_ALLOWED_ORIGINS` and is `APP_WEB_URL` on the VPS (checked 2026-12-11: `POST /auth/refresh` with that Origin
  returns 401 with `access-control-allow-origin`), so the backend needs no change. Any other origin (e.g. the
  `*.workers.dev` URL) gets HTTP 500 from the backend and cannot sign in unless it is added to `CORS_ALLOWED_ORIGINS`
  in `/opt/intellixbot/backend.env` (then `docker compose -f compose.prod.yaml up -d backend`).
- Cut-over: in the Worker, *Settings → Domains & Routes → Add → Custom domain* `dash.intellix.bot`, after removing the
  DNS record that points it at Vercel. Google sign-in keeps working because
  `https://dash.intellix.bot/api/v1/auth/google/callback` is proxied by the Worker.
- Keep `TRUST_PROXY` in mind: requests now arrive from Cloudflare egress IPs, so per-IP OTP limits count Worker traffic.

## Local checks

```bash
cd web-frontend
npm run typecheck
npm run cf:build
npx wrangler dev --port 8799        # serves .open-next/worker.js in workerd
npx wrangler deploy --dry-run --outdir /tmp/cf-dry
```

Verified 2026-12-11: 111/111 pages generated, gzip upload 2.53 MiB (Workers Free limit 3 MiB, Paid 10 MiB),
static pages served as cache HITs, dynamic routes (`/tasks/[taskId]`, `/super-admin/[[...section]]`) rendered,
`/api/v1/health` proxied to the backend, client hydration working.
