# Backup and Restore Runbook

## 1. Recovery Targets (RTO & RPO)

- **RPO (Recovery Point Objective — max data loss):** **5 minutes** in production via PostgreSQL
  point-in-time recovery (PITR) WAL archiving; **24 hours** for nightly encrypted logical dumps.
- **RTO (Recovery Time Objective — max downtime):** **1 hour** for full database + application
  restore in `ap-south-1` (Mumbai).

## 2. Production Backup Architecture

1. **PostgreSQL (AWS RDS, `ap-south-1` Mumbai):**
   - Automated daily snapshots + continuous WAL archiving with **at least 14 days** PITR retention.
   - Encrypted at rest with AWS KMS (`ap-south-1`).
   - Cross-region encrypted snapshot copy to **Hyderabad (`ap-south-2`, India)**.
2. **File Storage (Amazon S3, `ap-south-1` Mumbai):**
   - Bucket versioning enabled + **S3 Object Lock** (Governance/Compliance mode) against accidental
     or malicious deletion of documents, invoices, and recordings.
   - Cross-Region Replication (CRR) encrypted copy to **Hyderabad (`ap-south-2`, India)**.
3. **Master Encryption Key:**
   - AWS KMS CMK in `ap-south-1` with multi-region / offline backup of recovery material
     stored **separately** from database backups and S3 buckets.

## 3. Local / Staging Backup & Verification

```bash
pnpm backup:db       # Creates encrypted .data/backups/eigen-backup-<timestamp>.sql.enc
pnpm restore:check   # Restores latest backup into scratch DB, verifies migrations, row counts, RLS, secrets -> PASS/FAIL
```

## 4. How to Restore

### A. Restore Everything (Full Disaster Recovery)

1. Provision a new RDS PostgreSQL 16 + pgvector instance in `ap-south-1` (or `ap-south-2` if Mumbai is down) from the latest encrypted RDS snapshot.
2. Point `DATABASE_URL` and `MIGRATION_DATABASE_URL` to the restored instance.
3. Ensure S3 bucket points to the primary (or replicated `ap-south-2`) bucket and KMS key is accessible.
4. Run `pnpm db:migrate` (no-op if current) and verify `GET /api/v1/ready` returns `200`.

### B. Restore to a Point in Time (PITR)

1. In AWS RDS Console → **Restore to point in time**, select the exact UTC/IST timestamp just before the accidental change (e.g. `T - 2 minutes`).
2. Launch the restored instance, verify the data, and swap `DATABASE_URL` or copy the affected rows back.

### C. Restore One Company Only

1. Restore the RDS snapshot or PITR into a **temporary scratch instance** (never overwrite production).
2. Export the single company's rows (`WHERE organization_id = '<orgId>'`) using `pg_dump` or `buildCompanyExport`, or copy the missing records into production inside `withOrg(orgId, ...)`.
3. Terminate the temporary scratch instance once verified.

## 5. The Vultr server today

Until production moves to the AWS setup above, it runs on one Vultr server
([infra/vultr/README.md](../../infra/vultr/README.md), ADR 0091). Backups there:

- **What and when:** every night at 03:30 India time `infra/vultr/backup.sh` saves the database
  (`db-<time>.dump.enc`, pg_dump custom format), the database roles without passwords
  (`roles-<time>.sql.enc`) and the stored files (`files-<time>.tar.enc`, the object storage
  volume) to `/root/backups/nightly`, encrypted with `/root/.eigen-backup-key`. Database copies
  are kept 14 nights, file copies the 3 newest; off the server when `/root/.eigen-backup-offsite`
  is set up.
- **Proof it works:** each night the dump is restored into a scratch database and must have the
  same migrations and companies as the live one with row-level security forced, or the night
  counts as failed.
- **Alerts:** the worker emails platform support (staff Support settings) when the last backup
  failed, is more than 26 hours old, could not be copied off the server, or the disk is 85% full.
- **RPO / RTO here:** up to 24 hours of data (one night), about 1 hour to restore.

### Restore the database (as root on the server, or a new server with the same compose file)

```sh
cd /opt/eigen
C="docker compose -f docker-compose.vultr.yml --env-file .env.prod"
KEY=/root/.eigen-backup-key
F=/root/backups/nightly/db-<time>.dump.enc        # newest: ls -t /root/backups/nightly | head
# 1. Always try it in a scratch database first and look at the data:
$C exec -T postgres psql -U postgres -c "CREATE DATABASE eigen_restore"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass file:$KEY < $F \
  | $C exec -T postgres pg_restore -U postgres -d eigen_restore --exit-on-error
# 2. To replace production: stop the apps, swap the database, start them again.
$C stop api worker voice-agent
$C exec -T postgres psql -U postgres -c "ALTER DATABASE eigen_dev RENAME TO eigen_broken" \
  -c "ALTER DATABASE eigen_restore RENAME TO eigen_dev"
$C up -d api worker voice-agent
```

On a brand-new server, first restore the roles (`roles-<time>.sql.enc`, decrypted the same way,
into `psql -U postgres`) and set their passwords from `.env.prod`
(`ALTER ROLE eigen_app PASSWORD '...'`, the same for `eigen_owner`).

### Restore the stored files

```sh
$C stop api worker minio
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass file:$KEY < /root/backups/nightly/files-<time>.tar.enc \
  | docker run --rm -i --entrypoint tar -v eigen_minio-data:/data redis:7-alpine -C /data -xf -
$C up -d minio api worker
```

### Restore one company only

Restore into the scratch database (step 1), then copy the company's missing rows back as in
section 4C. Never overwrite production to bring back one company.
