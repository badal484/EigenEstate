# Alert Runbooks

Every alert below fires to the platform support email and appears as an in-app platform alert.
Thresholds are configured via `ALERT_*` environment variables (`.env.example`).

## 1. `API_ERROR_RATE_HIGH` (`ALERT_ERROR_RATE_PCT`, default 5%)

- **What it means:** More than 5% of API requests returned 5xx in the last 5 minutes.
- **First steps:** Open Sentry (filtered by `release` and `trace_id`) and `GET /api/v1/platform/system-health`. Check recent deploys or DB connectivity.

## 2. `API_SLOW_RESPONSE` (`ALERT_P95_MS`, default 1000 ms)

- **What it means:** API p95 latency exceeded threshold.
- **First steps:** Check `pg_stat_activity` for lock contention or slow queries, and check `ALERT_DB_CONN_PCT`.

## 3. `QUEUE_BACKLOG` / `QUEUE_OLD_JOBS` (`ALERT_QUEUE_BACKLOG`, default 500)

- **What it means:** `pgboss` has too many queued jobs or jobs older than the threshold.
- **First steps:** Check if `@eigen/worker` is running (`WORKER_DOWN`), inspect `pgboss.job` for stuck states, and scale worker replicas if needed.

## 4. `OUTBOX_LAG` (`ALERT_OUTBOX_LAG_SECONDS`, default 120s)

- **What it means:** Outbox events are waiting longer than 2 minutes to be relayed.
- **First steps:** Verify worker is running and `outbox_claim_batch` is not blocked; check `/platform/failed-jobs`.

## 5. `WORKER_DOWN` / `VOICE_AGENT_DOWN`

- **What it means:** Worker or Python voice agent missed its heartbeat.
- **First steps:** Check container/process health (`docker ps` / ECS task logs), restart service, verify `DATABASE_URL` and LiveKit connectivity.

## 6. `WEBHOOK_FAILURE_SPIKE`

- **What it means:** Multiple incoming webhooks (WhatsApp, Plivo, Razorpay, LiveKit) failed signature check or processing in the last hour.
- **First steps:** Check `webhook_events` / `billing_webhook_events` errors; verify provider webhook secrets were not rotated without updating Secrets Manager / Channels.

## 7. `NIGHTLY_RECONCILE_DIFF`

- **What it means:** The 02:30 IST nightly reconciliation found mismatched outbox events, stuck holds, or ledger discrepancies.
- **First steps:** Read the nightly report email, inspect the flagged IDs, and re-run affected idempotent handlers once fixed.

## 8. `BACKUP_FAILED`

- **What it means:** `pnpm backup:db`, `pnpm restore:check`, or RDS snapshot failed.
- **First steps:** Check disk space / S3 permissions / KMS access, run `pnpm backup:db && pnpm restore:check` manually, and follow [Backup & Restore](backup-restore.md).

## 9. `CERTIFICATE_EXPIRY`

- **What it means:** TLS certificate expires within 14 days.
- **First steps:** Verify ACM / Let's Encrypt auto-renewal and DNS validation records.

## 10. `DISK_NEAR_LIMIT` / `DB_CONNECTIONS_HIGH` (`ALERT_DB_CONN_PCT`, default 80%)

- **What it means:** Database connections or disk usage exceeded 80%.
- **First steps:** Check `pg_stat_activity` for idle-in-transaction connections, verify `DB_POOL_SIZE`, and expand RDS storage or connection pooler (PgBouncer) if needed.
