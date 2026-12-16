# ADR 0091: Backups, server alerts and one deploy path for the one-server production

Date: 2026-12-16. Status: accepted (owner: "do the rest", after the gaps review).

## Context

Production runs on one Vultr server (Docker Compose), not the AWS setup the backup runbook
describes. Checking it on 16 December found:

- **No backups.** No scheduled job; the only copies were made by hand and sat on the same disk.
- **Disk 82% full**, almost all of it (97 GB of 116 GB) Docker's leftover build cache.
- **No alert** for anything about the server itself (the proactive alerts are per company).
- **Deploys by hand**, with nothing on the server saying which commit runs (health showed
  `0.0.0`). That is how the server drifted from the repository before.
- **The API and web app answered on plain http** at the server's address (ports 4000 and 8080,
  open in the firewall and published by Docker), next to the https site.

## Decision

- **Nightly backup** (`infra/vultr/backup.sh`, systemd timer, 03:30 India time, outside calling
  hours): database (pg_dump custom format), roles without passwords and the object storage
  volume, encrypted with a key file kept only on the server and by the owner. A backup only
  counts if it restores: the dump is restored into a scratch database each night and must have
  the live migrations and companies with row-level security forced. 14 nights of database, 3
  of files, kept locally; an S3-compatible copy elsewhere when the owner creates the bucket.
  The same job trims Docker's build cache to 10 GB.
- **Server alerts through the worker**: the backup writes a small status file, mounted read-only
  into the worker (`OPS_STATUS_DIR`). Every 10 minutes the worker checks it and the disk
  (85%), and emails platform support (the existing staff alert email) once when a problem
  starts and once when it clears. No new table, no new provider; counts and times only.
  When the whole server is down nothing on it can send: an outside uptime check (owner item)
  covers that.
- **One deploy path** (`infra/vultr/deploy.sh`): only committed and pushed code; git archive to
  the server; images built with `APP_RELEASE=<commit>` (health now shows it, and Sentry gets
  it); restart only when no call is in progress; installs the compose file and backup timer.
- **Ports 4000 and 8080 only on the server itself** (`127.0.0.1`); the internet reaches the apps
  only through Caddy over https.

## Consequences

- Up to one night of data can be lost (RPO 24 h) until the AWS point-in-time setup exists.
- If the server's disk is lost and nothing was copied off it, the local backups go with it: the
  off-server bucket and a copy of the backup key are owner items in the launch checklist.
- The restore steps are in `docs/runbooks/backup-restore.md` section 5.
