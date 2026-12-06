# First-Time AWS Setup & Staging Apply Runbook

Follow these steps once before applying Terraform (`infra/terraform/`) for the first time.

## 1. Create AWS Account & Enable Billing Alerts

1. Create a dedicated AWS account (select **India** billing/tax details for GST).
2. Enable **IAM user/role access to Billing** in Account Settings.
3. Set a zero-spend / monthly budget alert in **AWS Billing -> Budgets** (e.g. \$80/mo for staging).

## 2. Set Up AWS IAM Identity Center (for CLI / Claude Code Access)

1. In **AWS IAM Identity Center** (`ap-south-1`), create a permission set `EigenAdmin` (or `PowerUserAccess` + IAM).
2. Create your user and assign it to the account.
3. On your Mac, install AWS CLI v2 (`brew install awscli terraform`) and configure SSO:
   ```bash
   aws configure sso
   aws sso login --profile eigen
   export AWS_PROFILE=eigen
   aws sts get-caller-identity
   ```

## 3. Connect Your Domain

1. Register or pick your domain (e.g. `eigenestate.in`).
2. Create a Route 53 Hosted Zone (or keep your existing DNS provider) and note the `zone_id`.
3. Set `APP_DOMAIN=staging.eigenestate.in` in `.env` and `infra/terraform/environments/staging.tfvars`.

## 4. Apply Staging Only (Never Production Yet)

```bash
cd infra/terraform
terraform init
terraform plan -var-file=environments/staging.tfvars
terraform apply -var-file=environments/staging.tfvars
```

5. Validate ACM DNS records for `staging.eigenestate.in` and `api.staging.eigenestate.in`.
6. Populate the Secrets Manager secret `eigen-staging/app-secrets` with **test-mode** provider keys (Razorpay test keys, fake/test WhatsApp & SMS, `ENABLE_DEMO_LOGIN=false`).
7. Run the smoke and journey tests against staging:
   ```bash
   E2E_BASE_URL=https://staging.eigenestate.in pnpm --filter @eigen/e2e exec playwright test --grep "@smoke|@journey"
   ```
