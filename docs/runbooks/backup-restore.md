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
