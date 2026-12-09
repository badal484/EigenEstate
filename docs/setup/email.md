# Send email from your own domain

This guide is for the company owner or administrator (with help from whoever manages your
website domain). Email from your own domain, for example `sales@asharealty.in`, looks
trustworthy and reaches the inbox instead of spam, but only when your domain says that Eigen
Estate may send for it.

Until you connect your own email, your service emails to customers (reminders, booking and
payment updates) go out through Eigen Estate's shared sender as "Your company via Eigen
Estate", with replies going to your reply-to address (at most 50 a day; marketing needs your own
email). Connecting your own email replaces it. Account emails (sign-in links, invitations) always
come from Eigen Estate itself.

## Eigen Estate's own emails (sign-in links, invitations, team alerts)

These go out through Nodemailer with the `SMTP_*` settings in `.env`. Locally they are caught by
Mailpit, or saved as files with `EMAIL_TRANSPORT=file`. To send them for real while testing,
a Gmail account works:

1. In your Google account turn on 2-Step Verification, then create an **app password**
   ([Google help](https://support.google.com/accounts/answer/185833)).
2. In `.env` (never in chat or git) set `EMAIL_TRANSPORT=smtp`, `SMTP_HOST=smtp.gmail.com`,
   `SMTP_PORT=465`, `SMTP_SECURE=true`, `SMTP_USER=` your Gmail address, `SMTP_PASS=` the app
   password, and `MAIL_FROM="Eigen Estate <your Gmail address>"` (Gmail sends only as you).
   For an address on your own domain use that domain's mail server instead, for example Zoho
   Mail India: `SMTP_HOST=smtp.zoho.in`, `SMTP_PORT=465`, `SMTP_SECURE=true`, a Zoho app
   password, and `MAIL_FROM="Eigen Estate <you@yourdomain>"` (a paid Zoho plan may be needed
   for SMTP).
   With Resend (what Eigen Estate uses): verify your domain in Resend, then
   `SMTP_HOST=smtp.resend.com`, `SMTP_PORT=465`, `SMTP_SECURE=true`, `SMTP_USER=resend`,
   `SMTP_PASS=` your Resend API key, `MAIL_FROM="Eigen Estate <no-reply@yourdomain>"`.
3. Restart the API and worker. Gmail allows about 500 emails a day; before launch switch to a
   proper email service (Amazon SES, Brevo, Resend) with your own domain.

## Option A: your existing email provider (SMTP)

Use this if your company already has email with Google Workspace, Microsoft 365, Zoho Mail or
your hosting company.

1. Ask your email provider for **SMTP** settings: server, port (587 or 465), user name and
   password. With Google Workspace or Microsoft 365, create an **app password** for this.
2. In Eigen Estate open **Messaging → Channels → Connect Email**, choose **SMTP**, and fill in
   the server, port, user name, password, the from address (for example
   `sales@asharealty.in`), the from name, and optionally a reply-to address.
3. Save. The password is encrypted for your company and never shown again.

Providers limit how many emails you may send per day (Google Workspace about 2,000). For
larger campaigns use option B.

## Option B: Amazon SES (large volumes)

1. In the AWS console choose the **Asia Pacific (Mumbai) ap-south-1** region and open
   **Amazon SES**.
2. Add your domain under **Verified identities** and add the DNS records it shows.
3. Ask AWS to move your account **out of the sandbox** (a short form) so you can email anyone.
4. Create an IAM user with only the `ses:SendEmail` and `ses:SendRawEmail` permissions and an
   access key.
5. In Eigen Estate choose **Amazon SES** and fill in the region, from address, from name and the
   access key. (Sending through SES is prepared but not switched on yet; use SMTP until it is.)

## Check your domain (SPF, DKIM, DMARC)

Mailbox providers check three DNS records on your domain. Your domain provider (GoDaddy,
Hostinger, Cloudflare, ...) adds them.

| Record    | What it says                                  | Example                                          |
| --------- | --------------------------------------------- | ------------------------------------------------ |
| **SPF**   | Which servers may send email for your domain  | `v=spf1 include:_spf.google.com ~all`            |
| **DKIM**  | A signature key, so emails cannot be faked    | given by your email provider or SES              |
| **DMARC** | What to do with emails that fail SPF and DKIM | `v=DMARC1; p=none; rua=mailto:dmarc@your-domain` |

On **Messaging → Channels**, type your domain under **Check your email domain** and press
**Check**. All three should say **Found**.

## Good to know

- **Unsubscribe:** every marketing email has an unsubscribe link (and the one-click header
  Gmail and Yahoo require). A customer who unsubscribes gets no more marketing email from your
  company, immediately; service emails about their enquiry still arrive.
- **Bounces:** addresses that bounce are put on your do-not-contact list automatically.
