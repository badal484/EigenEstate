# 0007. MinIO locally, AWS S3 (Mumbai) later

- **Status:** accepted
- **Date:** 2026-12-04

## Context

Documents and media need file storage. Indian customer data should stay in India
(ap-south-1, Mumbai) when we deploy. Locally, nobody should need a cloud account.

## Decision

Use the S3 API everywhere (`@aws-sdk/client-s3`). Locally, MinIO in Docker stands in for S3
(`S3_ENDPOINT=http://localhost:9000`, path-style). In production, leave `S3_ENDPOINT` empty and use
AWS S3 in `ap-south-1`. Mailpit catches all email locally.

Note: MinIO's company stopped publishing new free Docker images in late 2025. The last published
image works for local development. If it stops being available, any S3-compatible local server
can replace it without code changes (only `docker-compose.yml` changes).

## Consequences

The same code runs locally and in production; switching storage is a configuration change.
