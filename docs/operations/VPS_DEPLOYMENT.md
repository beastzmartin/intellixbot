# Backend Deployment (VPS)

The backend runs on the production VPS with Docker Compose and is reachable over HTTPS through a
Cloudflare tunnel. **No secrets are in this file or in the repository.** Server credentials are kept
locally in the git-ignored `.private/SERVER_CREDENTIALS.md`; app secrets live only on the server.

## The rule: push first, then deploy

1. Commit the change.
2. **Push it to GitHub** (`git push origin <branch>`). GitHub is the record of what is deployed.
3. Run the deploy script:

   ```bash
   infrastructure/deploy/deploy-backend.sh
   ```

The script refuses to deploy a commit that is not on GitHub. It deploys only that commit's
`backend/` folder (uncommitted edits are never shipped), rebuilds the image, runs
`prisma migrate deploy`, restarts the API, waits for the health check, and writes the deployed
commit to `/opt/intellixbot/DEPLOYED_COMMIT` on the server.

## Layout on the server (`/opt/intellixbot`)

| Path | Purpose |
|---|---|
| `compose.prod.yaml` | Postgres 16, Redis 7.2, backend (bound to `127.0.0.1:4000`), `migrate` (profile `tools`) |
| `.env` | Database and Redis passwords (root-only, generated on the server) |
| `backend.env` | Backend environment: `NODE_ENV=production`, secrets, WhatsApp, CORS, public URL (root-only) |
| `backend/` | The currently deployed backend source; `backend.prev/` is the previous one |
| `DEPLOYED_COMMIT` | Branch and commit currently live |

Postgres and Redis publish no ports; the API is only reachable through the tunnel.

## HTTPS (Cloudflare)

The systemd service `intellix-tunnel` runs a Cloudflare quick tunnel to `127.0.0.1:4000`.
Its `*.trycloudflare.com` address **changes whenever the tunnel or server restarts**. When it does,
update `API_PUBLIC_URL` and `CORS_ALLOWED_ORIGINS` in `backend.env` and restart the backend. For a
permanent address, move to a named tunnel on a Cloudflare-managed domain.

## Common operations

```bash
# Logs
ssh root@162.35.39.181 'docker logs --tail 100 -f intellix-backend'
# Restart after editing backend.env
ssh root@162.35.39.181 'cd /opt/intellixbot && docker compose -f compose.prod.yaml up -d backend'
# What is live
ssh root@162.35.39.181 'cat /opt/intellixbot/DEPLOYED_COMMIT'
```

## Notes

- Do not change `AUTH_ENCRYPTION_KEY` once set; it encrypts stored credentials.
- The server also hosts unrelated apps (ports 3000, 5001, MySQL, aaPanel nginx). Leave them alone.
