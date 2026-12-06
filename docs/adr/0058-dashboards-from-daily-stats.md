# 0058. Dashboards from stored daily numbers plus live today

- **Status:** accepted
- **Date:** 2026-12-06

## Decision

- A nightly job (01:30 India time) stores per-day numbers per metric with the owner, team,
  project and partner firm in `dashboard_daily_stats`; rebuilding a day deletes and inserts,
  so it is safe to repeat. Today is counted live with the same queries.
- Reading goes through `withMember`, so RLS applies the reader's record scope to the stored
  rows exactly as to contacts and deals: an agent sees their own numbers, a partner their
  firm's.
- CSV export needs `reports.export`, is audited (`export.created`) and masks phones. The weekly
  summary email is opt-in per person (`set_weekly_report`).
