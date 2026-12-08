# First-Time AWS Setup & Marketing Website Deployment

## 1. Marketing Website Hosting (`apps/site`)

The public marketing website (`apps/site`) is a static Astro build hosted on its own S3 bucket and CloudFront distribution at the root domain (e.g. `eigenestate.com` and `www.eigenestate.com`), while the product web app lives at `app.<domain>`.

See [`infra/terraform/site.tf`](../../infra/terraform/site.tf) for the S3 bucket, Origin Access Control (OAC), CloudFront distribution (with India edge locations via `PriceClass_200` and clean URL rewrite function), and custom 404 handling.

### Build and Upload

```bash
PUBLIC_SITE_URL=https://eigenestate.com \
PUBLIC_APP_URL=https://app.eigenestate.com \
PUBLIC_API_URL=https://api.eigenestate.com \
PUBLIC_SITE_KEY=<production-site-key> \
pnpm --filter @eigen/site build

aws s3 sync apps/site/dist s3://<marketing_site_bucket> --delete
aws cloudfront create-invalidation --distribution-id <distribution_id> --paths "/*"
```

## 2. Production "Eigen Estate" Company & Lead-Capture Setup

In local development, `pnpm db:seed` creates an `Eigen Estate` organization (`slug: eigen-estate`), a lead-capture key `sk_eigen_estate_site_localhost` (allowing `localhost` and `127.0.0.1`), and AI Advisor FAQs.

In production (`NODE_ENV=production` refuses demo seeds):

1. Sign up or create the **Eigen Estate** organization in the product (`app.eigenestate.com`).
2. In **Settings → CRM → Website Lead Capture**, create a new site key with allowed domains `eigenestate.com` and `www.eigenestate.com`, and set the consent text and version (`2026-12-06-v1`).
3. In **Settings → AI Advisor**, select that site key for the web chat widget, enable `AI_REPLIES`, set brand color `#0d9488`, and add the product FAQs from `docs/PRODUCT-OVERVIEW.md` to the knowledge base.
4. Pass the generated `sk_...` key as `PUBLIC_SITE_KEY` when building `apps/site`.
