# Key and Secret Rotation Runbook

All company provider secrets (WhatsApp, Plivo, SMTP, Razorpay, etc.) are encrypted with
per-company 256-bit data keys (DEKs), which are wrapped by the Master Key (AWS KMS in
`ap-south-1` Mumbai in production, or `MASTER_ENCRYPTION_KEY` in local development).

## 1. Rotate per-company data keys (`pnpm keys:rotate`)

Use this on a schedule (e.g. quarterly) or if a single company's data key is suspected compromised:

```bash
# All companies (or pass --org <organizationId> for one company):
pnpm keys:rotate
```

This generates a new 256-bit DEK for each company, marks the previous DEK `RETIRED`, and
re-encrypts all `channel_connections.encryptedSecrets` with the new version.

## 2. Rotate the Master Key (`pnpm keys:rotate --master`)

### Production (AWS KMS in `ap-south-1`)

1. Enable automatic annual key rotation on the KMS CMK in AWS KMS (`ap-south-1`), or create a
   new KMS CMK and update `KMS_KEY_ID`.
2. If switching to a new CMK, keep decrypt permissions on the old CMK until re-wrapping finishes.
3. Raise `MASTER_ENCRYPTION_KEY_VERSION` (e.g. from `1` to `2`).
4. Run:
   ```bash
   pnpm keys:rotate --master
   ```
5. Verify with `pnpm restore:check` (decrypts a sample of secrets) before removing decrypt
   permissions on the old CMK.

### Local / Staging (`MASTER_KEY_PROVIDER=env`)

1. Move the current `MASTER_ENCRYPTION_KEY` into `MASTER_ENCRYPTION_KEYS_PREVIOUS` with its
   version, e.g. `MASTER_ENCRYPTION_KEYS_PREVIOUS="1:<old-key>"`.
2. Set the new `MASTER_ENCRYPTION_KEY` and increment `MASTER_ENCRYPTION_KEY_VERSION=2`.
3. Restart API and worker, then run:
   ```bash
   pnpm keys:rotate --master
   ```
4. Once `re-wrapped N data key(s)` completes, remove the old key from `MASTER_ENCRYPTION_KEYS_PREVIOUS`.

## 3. Rotate Provider & Application Secrets

| Secret                                     | Where it lives                     | Rotation steps                                                                                                                               |
| ------------------------------------------ | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `SESSION_SECRET`                           | Secrets Manager / `.env`           | Deploy new value; existing sessions remain valid (cookie-less lookup via DB hash), CSRF tokens refresh automatically.                        |
| `MFA_ENCRYPTION_KEY`                       | Secrets Manager / `.env`           | Rotate only during maintenance or re-encrypt `users.two_step_secret_enc` with old->new key.                                                  |
| `ADVISOR_SERVICE_TOKEN` / `ADVISOR_SECRET` | Secrets Manager / `.env`           | Update API + voice-agent together; active calls finish within 15 min.                                                                        |
| `EVIDENCE_SIGNING_KEY`                     | Secrets Manager / `.env`           | **Keep old key** for verifying historical packs; add new key for new packs.                                                                  |
| `DOCUMENT_LINK_SECRET`                     | Secrets Manager / `.env`           | Rotate anytime; existing 5-minute download links expire within 5 minutes.                                                                    |
| Meta WhatsApp Token                        | Settings → Channels (DB encrypted) | Generate new system-user token in Meta Business → save in Channels → run `pnpm keys:rotate --org <id>` if needed → revoke old token in Meta. |
| Plivo Auth Token                           | Settings → Channels / `.env`       | Generate new token in Plivo Console → update Channels / Secrets Manager → revoke old token.                                                  |
| SMTP Password                              | Settings → Channels / `.env`       | Create new SMTP credential in SES/provider → update Channels / Secrets Manager → delete old credential.                                      |
| Razorpay Key & Webhook Secret              | Staff Billing page (DB encrypted)  | Generate new key/secret in Razorpay Dashboard → save on Staff Billing page → expire old key in Razorpay.                                     |
| LiveKit API Key/Secret                     | Secrets Manager / `.env`           | Create new key pair in LiveKit Cloud → update API & voice-agent → revoke old key.                                                            |
| Anthropic / Sarvam / Voyage Keys           | Secrets Manager / `.env`           | Create new key in provider console → update API, worker & voice-agent → revoke old key.                                                      |
