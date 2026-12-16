# Production server (Vultr)

Production runs on one Vultr server with Docker Compose. The live files sit in `/opt/eigen` and
are used with `docker compose -f docker-compose.vultr.yml --env-file .env.prod ...` (always with
`--env-file`, or the storage and database settings come out empty). ADR 0091.

- `docker-compose.vultr.yml`: the services as they run in production (no secrets: values come from
  `.env.prod`, which is never committed). `deploy.sh` installs it on every deploy.
- `Caddyfile.example`: the web server; the live file has the real contact email and host names.
- `deploy.sh`: the one way to deploy (see the top of the file). It refuses uncommitted or
  unpushed code, waits until no call is in progress before restarting, and stamps the commit:
  `/opt/eigen/VERSION` and the `version` in `/api/v1/health`.
- `backup.sh` with `eigen-backup.service` / `eigen-backup.timer`: the nightly backup at 03:30
  India time. It saves the database, the database roles and the stored files (documents,
  recordings), all encrypted, restores the database into a scratch database to prove the backup
  works, copies it off the server when that is set up, and trims old copies and Docker's build
  cache. The result is written to `/root/backups/status/backup.json`; the worker reads it every
  10 minutes (`OPS_STATUS_DIR`) and emails platform support when a backup fails, is missing or
  the disk is 85% full, and again when it is fixed.

## Files on the server that are not in the repository

| File                          | What it is                                                |
| ----------------------------- | --------------------------------------------------------- |
| `/opt/eigen/.env.prod`        | every secret and setting                                  |
| `/opt/eigen/Caddyfile`        | the live web server configuration                         |
| `/root/.eigen-backup-key`     | the backup encryption key: **keep a copy off the server** |
| `/root/.eigen-backup-offsite` | optional: where to copy backups off the server (below)    |

## Copying backups off the server

Create an S3-compatible bucket in another place (for example Vultr Object Storage in an India
region, with a 30-day lifecycle rule), then on the server:

```sh
cat > /root/.eigen-backup-offsite <<'CONF'
MC_HOST_off=https://<access key>:<secret key>@<storage host>
OFFSITE_BUCKET=<bucket name>
CONF
chmod 600 /root/.eigen-backup-offsite
systemctl start eigen-backup.service && cat /root/backups/status/backup.json   # "offsite":"copied"
```

Restore steps: [docs/runbooks/backup-restore.md](../../docs/runbooks/backup-restore.md#5-the-vultr-server-today).
