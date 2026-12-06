# Deploy & Rollback Runbook

## Automated Deployment (GitHub Actions OIDC)

- Workflow: [`.github/workflows/deploy.yml`](../../.github/workflows/deploy.yml)
- Authentication: GitHub Actions assumes `eigen-<env>-github-deploy` via OIDC (`id-token: write`); no long-lived AWS access keys are stored in GitHub.
- **Staging** deploys automatically on push to `main` (or manually via `workflow_dispatch`).
- **Production** deploys **only manually** via `workflow_dispatch` with `environment=production` and GitHub Environment approval.

### Release Order (Zero-Downtime, Expand-Contract)

1. Build & push immutable Docker images (`api`, `worker`, `voice-agent`) tagged with the commit SHA to Amazon ECR.
2. Build `apps/web` static bundle, sync to S3, and invalidate CloudFront.
3. Run one-off ECS Fargate task: `pnpm --filter @eigen/db migrate` (migrations must be expand-contract: never drop/rename columns used by the running version in the same release).
4. Update ECS services (`api`, `worker`, `voice-agent`) and wait for `services-stable`.
5. Verify `GET https://api.<domain>/api/v1/ready` returns `200 OK`.

## One-Command Rollback

Run from a machine with AWS credentials (or trigger `workflow_dispatch` with `rollback_tag` set to the previous commit SHA):

```bash
./scripts/rollback-ecs.sh staging
# or for production:
./scripts/rollback-ecs.sh production
```

This reverts `api`, `worker`, and `voice-agent` ECS services to their previous task definition revision and waits for stabilization. Because migrations are expand-contract, the previous code version remains compatible with the database schema.
