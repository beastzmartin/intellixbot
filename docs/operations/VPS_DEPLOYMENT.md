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

## Data is never reset

Deploying, redeploying, rehosting or updating must keep every existing record.

- Postgres, Redis and uploaded files live in the Docker volumes `intellixbot_pg_data`,
  `intellixbot_redis_data` and `intellixbot_uploads`. Rebuilding or recreating containers keeps them.
  **Never** run `docker compose down -v`, `docker volume rm`, `docker volume prune` or
  `docker system prune --volumes`.
- Migrations run with `prisma migrate deploy`, which only applies new migrations. **Never** run
  `prisma migrate reset` or `prisma db push --force-reset` on the server.
- Before migrating, the deploy script saves `backups/pre-deploy-<time>.sql.gz` (newest 10 kept, folder
  readable by root only) and stops the deploy if the backup fails.
- Restore a backup (only after asking the owner):
  `gunzip -c backups/<file>.sql.gz | docker exec -i intellix-postgres psql -U intellix -d intellix`
  into an empty database.
- Moving to a new server: copy a fresh `pg_dump` and the `intellixbot_uploads` volume across, restore
  them, then start the backend. Never start a new server with an empty database.

## Layout on the server (`/opt/intellixbot`)

| Path | Purpose |
|---|---|
| `compose.prod.yaml` | Postgres 16, Redis 7.2, backend (bound to `127.0.0.1:4000`), `migrate` (profile `tools`) |
| `.env` | Database and Redis passwords (root-only, generated on the server) |
| `backend.env` | Backend environment: `NODE_ENV=production`, secrets, WhatsApp, CORS, public URL (root-only) |
| `backend/` | The currently deployed backend source; `backend.prev/` is the previous one |
| `DEPLOYED_COMMIT` | Branch and commit currently live |
| `backups/` | Database dumps taken before each deploy (root-only) |

Postgres and Redis publish no ports; the API is only reachable through the tunnel.

## HTTPS (Cloudflare)

The public backend address is `https://backend.intellix.bot` (Cloudflare, forwarding to `127.0.0.1:4000`).
It is permanent. `API_PUBLIC_URL` in `backend.env` must use it. The earlier temporary tunnel address is
retired and must not be used anywhere.

## Test mode vs production

The server currently runs in **test mode** (`NODE_ENV=development` with `DEFAULT_TEST_OTP` set), so
logins use the fixed test code instead of WhatsApp. Production refuses to start with a test code. To
go live: `NODE_ENV=production`, remove `DEFAULT_TEST_OTP`, `PLATFORM_ADMIN_MFA_OPTIONAL=false`, and set
`INTELLIX_ACCESS_TOKEN` and `ADMIN_PHONE_NUMBER`. The production values are kept in
`backend.env.production.bak` on the server.

## Changing environment values

Edit `/opt/intellixbot/backend.env` (aaPanel → Files, or SSH), then **recreate** the container with
`docker compose -f compose.prod.yaml up -d backend`. Restarting the container from aaPanel's Docker
page keeps the old values, because `env_file` is only read when the container is created.

## Common operations

```bash
# Logs
ssh root@162.35.39.181 'docker logs --tail 100 -f intellix-backend'
# Restart after editing backend.env
ssh root@162.35.39.181 'cd /opt/intellixbot && docker compose -f compose.prod.yaml up -d backend'
# What is live
ssh root@162.35.39.181 'cat /opt/intellixbot/DEPLOYED_COMMIT'
```

## Read-only reports after a deploy

The production container holds only compiled code (no `src/`, no `ts-node`), so `npm run <script>` forms that
use `ts-node` do not work there. Run the compiled script inside the running backend container instead; it uses
the container's own `DATABASE_URL`.

- **Members who still get HRMS (RBAC-HRMS-002, DEC-337)** — read-only, changes nothing. Lists workspace copies
  of the "Employee / Member" role, custom roles and per-member overrides that still grant `hrms.*`. Review the
  list with the workspace owners; remove the permission in Members & Roles only where it was not given on purpose.

  ```bash
  ssh root@162.35.39.181 'docker exec intellix-backend node dist/scripts/report-member-hrms-access.js'
  ```

  Locally (development or a `_test` database): `npm run rbac:report-member-hrms` in `backend/`.

## Notes

- Do not change `AUTH_ENCRYPTION_KEY` once set; it encrypts stored credentials.
- The server also hosts unrelated apps (ports 3000, 5001, MySQL, aaPanel nginx). Leave them alone.
