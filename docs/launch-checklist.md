# Launch checklist (owner)

Everything that only the owner can do by hand before real customers use Eigen Estate:
accounts, keys, lawyer and accountant checks, business decisions and the final go-live steps.
The software already enforces its rules; these items are what it cannot do for you.

Tick an item (`[x]`) when it is done. **Every new prompt (Prompt 7 onwards) must add its own
owner items here** (rule in `CLAUDE.md`).

Last updated: 16 December 2026 (server backups, alerts and deploys added to section 6).

## 1. Accounts and KYC

- [ ] **Docker Desktop**: install and open it once; it runs the local database, file storage
      and test mailbox. → [README: install the tools](../README.md#1-install-the-tools-one-time)
- [ ] **GitHub CLI (`gh`)** (optional): lets you look at CI runs and branches from the
      terminal. Install from <https://cli.github.com> and run `gh auth login`.
      → [README: everyday commands](../README.md#everyday-commands)
- [ ] **Meta Business account and WhatsApp Business number**: verified business, display name,
      permanent access token, webhook, approved message templates.
      → [WhatsApp setup](setup/whatsapp.md)
- [ ] **DLT registration for SMS**: register the company, sender header and every SMS template
      on a DLT portal; India blocks unregistered business SMS. → [SMS and DLT](setup/sms-dlt.md)
- [ ] **Plivo account (India) with KYC**: Indian registered company, certificate of
      incorporation, GST registration; rent the numbers you need. → [Plivo setup](setup/plivo.md)
- [ ] **Declare automated (A2P) calls to Plivo** with every number the AI will call from (TRAI,
      September 2026); undeclared AI calls count as spam. Then tick "Declared to our telecom
      provider for automated (AI) calls" on the number. → [Plivo setup](setup/plivo.md#1-account-and-kyc)
- [ ] **LiveKit Cloud in the India region**: API key and secret, SIP inbound trunk and dispatch
      rule, SIP outbound trunk, webhook URL. → [LiveKit setup](setup/livekit.md#production-later-not-deployed-yet)
- [ ] **Outgoing calls start in India**: set "destination country" India on the LiveKit outbound
      trunk (calls to Indian numbers; Plivo requires it). Without it calls can connect with no
      sound either way. ⚖️ LiveKit's "Data region" (United States) stores its own data: ask the
      lawyer under DPDP. → [LiveKit region pinning](https://docs.livekit.io/telephony/features/region-pinning/)
- [ ] **Sarvam account**: speech to text and text to speech for Indian languages.
      → [Sarvam setup](setup/sarvam.md#get-a-key)
- [ ] **Anthropic account**: the AI model behind the advisor (chat, WhatsApp and voice).
      → [README: AI advisor](../README.md#11-try-the-ai-advisor-no-ai-account-needed)
- [ ] **Voyage AI account**: search over project documents and FAQs in many languages.
      → [ADR 0024](adr/0024-multilingual-embeddings.md)
- [ ] **Email from your own domain**: an SMTP provider or Amazon SES, plus SPF, DKIM and DMARC
      records at your domain provider, so emails reach the inbox. → [Email setup](setup/email.md)

## 2. Keys to add to `.env`

Real keys go only in `.env` on your own machine or in the server's secret store, never in the
repository. `.env.example` lists every setting with a safe placeholder.

- [ ] `ANTHROPIC_API_KEY` or `GEMINI_API_KEY`: turns on the real AI model (without either key,
      `ADVISOR_MODEL_PROVIDER=auto` falls back to the fake rule-based model). → [.env.example](../.env.example)
- [ ] `VOYAGE_API_KEY`: real document search (without it a fake search is used).
      → [.env.example](../.env.example)
- [ ] `SARVAM_API_KEY`: real voices and speech recognition (without it calls run in text mode).
      → [Sarvam setup](setup/sarvam.md#get-a-key)
- [ ] `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_SIP_OUTBOUND_TRUNK_ID`:
      the call rooms and outgoing calls. → [LiveKit setup](setup/livekit.md)
- [ ] `PLIVO_AUTH_ID`, `PLIVO_AUTH_TOKEN`: phone calls and SMS (company keys can also be entered
      on **Settings → Channels**, where they are encrypted). → [Plivo setup](setup/plivo.md)
- [ ] WhatsApp keys (access token, phone number id, webhook verify token): entered on
      **Settings → Channels**, stored encrypted. → [WhatsApp setup](setup/whatsapp.md)
- [ ] `SMTP_HOST`, `SMTP_PORT`, `MAIL_FROM` (and SMTP user and password): sending email from
      your domain. → [Email setup](setup/email.md)
- [x] **Eigen Estate's own emails go out through Resend** (free plan: about 3,000 a month, 100 a
      day) from no-reply@eigenestate.com; eigenestate.com is verified there. Revoke the old Gmail
      app password. → [Email setup](setup/email.md)
- [ ] **Give the shared sender its own subdomain**: in Resend add `mail.eigenestate.com`, put
      its 3 DNS records at GoDaddy, then set `SHARED_EMAIL_FROM=notifications@mail.eigenestate.com`
      in `.env`. Companies without their own email send reminders from it; a subdomain keeps
      their spam complaints away from eigenestate.com. → [ADR 0074](adr/0074-shared-email-sender.md)
- [ ] **Watch bounces and complaints in Resend** (Metrics) once companies use the shared sender;
      pause a company's shared sender on the Channels page if it gets complaints.
- [ ] **Top up Sarvam credit** (dashboard.sarvam.ai): the scan reader answered "402 Payment
      Required" on 9 Dec 2026, so scanned documents (photos, Hindi and Marathi scans) wait unread
      until the account has credit. Then run the accuracy test again for the 4 scans.
      → [Sarvam setup](setup/sarvam-documents.md)
- [ ] **Run the document accuracy test before launch** and after any change of AI model:
      `pnpm --filter @eigen/documents eval` (about 10 minutes, a few rupees). It reads the 15
      sample documents with the real AI and writes a score to `evals/reports/`. Look at any ❌.
      → [latest report](../evals/reports/)
- [ ] **Upgrade Resend to Pro** (about $20 a month) before you pass about 100 emails a day, and
      put the production API key only on the server. → [Resend pricing](https://resend.com/pricing)
- [ ] Replace every `local-dev-only-...` secret with a long random value on the server:
      `SESSION_SECRET`, `MFA_ENCRYPTION_KEY`, `MASTER_ENCRYPTION_KEY`, `ADVISOR_SERVICE_TOKEN`,
      `ADVISOR_SECRET`, database passwords. → [.env.example](../.env.example)

## 3. Lawyer checks ⚖️

- [ ] **Terms of Service**: the current text is a placeholder; a lawyer must write the real one.
      → [Terms (draft)](legal/terms.md)
- [ ] **Privacy Notice (DPDP Act 2023)**: a lawyer must review the draft before launch.
      → [Privacy Notice (draft)](legal/privacy.md)
- [ ] **Grievance officer**: name a person and a contact address in the Privacy Notice (DPDP).
      → [Privacy Notice (draft)](legal/privacy.md)
- [ ] **Consent texts**: the website form and chat widget consent wording (English and Hindi)
      that customers accept; each version is stored as evidence (set in the advisor and
      website settings). → [ADR 0017](adr/0017-website-lead-capture.md), [ADR 0030](adr/0030-web-chat-widget.md)
- [ ] **AI calls without announcing the AI** ⚖️: calls no longer start with "I'm an AI
      assistant" (the advisor still says so whenever asked). Ask the lawyer whether TRAI's A2P rules
      or the DPDP Act need it said up front. → [ADR 0070](adr/0070-no-ai-announcement-in-call-openings.md)
- [ ] **Number series for service callbacks**: may your company use a 1601-series number or an
      ordinary number for now? → [Calling rules](setup/calling-rules-india.md#checklist-before-the-first-real-call-️)
- [ ] **Is real estate in TRAI's 1601 Phase II** (announced 27 November 2026), and by when must
      you move? → [Calling rules](setup/calling-rules-india.md#tcccpr-2018-and-its-amendments-trai)
- [ ] **When the A2P (automated call) declaration rule applies to you** (phased commencement).
      → [Calling rules](setup/calling-rules-india.md#tcccpr-2018-and-its-amendments-trai)
- [ ] **Complaint threshold**: how many customer complaints trigger action against a sender.
      → [Calling rules](setup/calling-rules-india.md#tcccpr-2018-and-its-amendments-trai)
- [ ] **Calling hours**: confirm 09:00 to 21:00 India time is right for AI calls.
      → [Calling rules](setup/calling-rules-india.md#tcccpr-2018-and-its-amendments-trai)
- [ ] **DPDP dates**: when the notice and consent duties apply (sources say 13 May 2027 for the
      core duties) and that recordings and transcripts are handled correctly.
      → [Calling rules](setup/calling-rules-india.md#personal-data-dpdp-act-2023-and-rules-2025)
- [ ] **Commercial use of generated voices**: check Sarvam's terms for the apology recordings
      and voices. → [Sarvam setup](setup/sarvam.md#apology-recordings)

## 4. Chartered accountant checks

- [ ] **GST on cost sheets**: the GST rates and lines shown on price quotes and frozen at
      booking (GST shown separately). → [ADR 0016](adr/0016-no-double-booking.md)
- [ ] **Your company's GSTIN, PAN and RERA numbers** entered in the company wizard are correct.
      → [PROGRESS: Prompt 2](../PROGRESS.md)
- [ ] **Usage costs**: the per-call cost estimates (phone, speech, AI model) and the dollar to
      rupee rate `ADVISOR_USD_INR_RATE` used for AI costs. → [Sarvam cost](setup/sarvam.md#cost-checked-5-december-2026)
- [ ] **How you will bill your customers** for Eigen Estate (subscription and usage, GST on
      invoices). → [Architecture: billing](architecture.md#billing-prompt-9)
- [ ] **GST on our own invoices** ⚖️: SAC 998315, 18%, place of supply, invoice fields,
      numbering, credit notes and GST on wallet top-ups. →
      [GST notes](legal-rules.md#gst-on-our-own-invoices-prompt-9)
- [ ] **Upgrades in the middle of a month** ⚖️: when a company moves up (for example Starter to
      Growth), it gets a separate invoice that day for the price difference for the days left,
      plus GST. Confirm this is the right way to invoice it. →
      [ADR 0067](adr/0067-upgrade-now-pay-the-rest.md)
- [ ] **TDS customers deduct** from our fees (section 194J or the 2025 Act equivalent): how you
      will record it and collect certificates. →
      [GST notes](legal-rules.md#gst-on-our-own-invoices-prompt-9)

## 5. Settings to decide

- [ ] **Confirm call costs in writing**: ask Plivo and LiveKit for written per-minute rates and
      check Sarvam and Google prices every quarter; the plan prices assume about ₹3.50 a minute.
      → [ADR 0080](adr/0080-plan-prices-and-the-wallet.md)
- [ ] **Dollar rate for Plivo call costs**: Plivo bills the call trunk in US dollars. Tell the
      developer the rupees-per-dollar on your Plivo invoice; it is set as
      `TELEPHONY_USD_INR_RATE` (96.50 for now, from a July 2026 rate). Only cost reports and
      campaign budgets use it, not customer bills. → [.env.example](../.env.example)
- [ ] **Onboarding fee and paid pilot**: decide whether to charge one-time onboarding (suggested
      ₹14,999) and a ₹4,999 pilot credited to the first month; both need building first.
      → [ADR 0080](adr/0080-plan-prices-and-the-wallet.md)
- [ ] **Website voice samples**: have a native speaker check each of the 11 sample lines in
      `apps/site/src/content/voice-samples.json`, then run `pnpm site:voices` again.
      → [Sarvam setup](setup/sarvam.md#voices)
- [ ] **Real prices**: replace the demo price lists with your real ones (versioned; every change
      is audited). → [README: try the CRM](../README.md#9-try-the-crm)
- [ ] **Business hours**: working hours for handover to a person and for callbacks
      (Settings → Advisor). → [ADR 0029](adr/0029-handover-and-reply-modes.md)
- [ ] **DND provider**: until one is connected, promotional calls and SMS stay blocked.
      → [Calling rules](setup/calling-rules-india.md#what-the-app-enforces-so-nobody-has-to-remember)
- [ ] **140-series number** for promotional calls (only after a DND provider is connected).
      → [Plivo setup](setup/plivo.md#1-account-and-kyc)
- [ ] **Voice settings**: voices per language, pronunciation list, transfer list, recording
      retention (default 90 days), maximum call length. → [Sarvam: voices](setup/sarvam.md#voices)
- [ ] **AI reply mode** per channel (AI replies or AI drafts) and the monthly AI budget.
      → [ADR 0029](adr/0029-handover-and-reply-modes.md)
- [ ] **Listen to the opening line** in every language you use (Voice settings → Play sample).
      → [Calling rules](setup/calling-rules-india.md#checklist-before-the-first-real-call-️)

## 6. Before go-live

- [ ] **Back up the master encryption key** (`MASTER_ENCRYPTION_KEY`) somewhere safe and
      offline. Without it, saved provider keys and recordings cannot be read again.
      → [ADR 0021](adr/0021-envelope-encryption-for-provider-secrets.md)
- [ ] **Set `API_PUBLIC_URL`** to the public https address of the API; webhooks from Meta,
      Plivo and LiveKit use it. → [.env.example](../.env.example)
- [ ] **Run the real AI evaluations** with your key and read the reports: `pnpm eval:advisor`
      (89 conversations, including the new `style` set) and `pnpm eval:voice` (21 calls). → [README: AI advisor](../README.md#11-try-the-ai-advisor-no-ai-account-needed)
- [ ] **Measure call speed** on real calls: Voice health must show p50 under 1.5 s and p95 under
      2.5 s, and the sentence check near 50 ms. → [ADR 0038](adr/0038-voice-trade-offs.md)
- [ ] **Generate the apology recordings** once with a Sarvam key.
      → [Sarvam setup](setup/sarvam.md#apology-recordings)
- [ ] **Record call consent** for every contact the AI will call.
      → [Calling rules](setup/calling-rules-india.md#checklist-before-the-first-real-call-️)
- [ ] **Demo login stays off** in production (`ENABLE_DEMO_LOGIN=false`; the apps refuse to
      start otherwise). → [.env.example](../.env.example)
- [ ] **Create the first platform staff account** with `pnpm platform:create-admin` (there is no
      way to do it from the website). → [README: staff](../README.md#15-eigen-estate-staff-platform-admin)

- [ ] **Save the backup key off the server.** On the server, `cat /root/.eigen-backup-key`, and
      keep that line in your password manager. Without it no backup can be read, not even ours.
      → [Server README](../infra/vultr/README.md#files-on-the-server-that-are-not-in-the-repository)
- [ ] **Create a storage bucket for off-server backups** (for example Vultr Object Storage in an
      India region, with a 30-day delete rule) and send the access key to the developer to put
      in `/root/.eigen-backup-offsite`. Until then backups live only on the server's own disk.
      → [Copying backups off the server](../infra/vultr/README.md#copying-backups-off-the-server)
- [ ] **Set up a free uptime check** (for example UptimeRobot or Better Stack) on
      `https://eigenestate.com/api/v1/health` and `https://eigenestate.com/`, every 5 minutes,
      alerting your phone. It is the only alarm when the whole server is down.
      → [ADR 0091](adr/0091-one-server-backups-alerts-deploys.md)
- [ ] **Try a restore once** with the developer (into a scratch database, never over
      production), so you know it works before you need it.
      → [Restore steps](runbooks/backup-restore.md#5-the-vultr-server-today)

## 7. Campaigns and follow-up journeys (Prompt 7)

- [ ] **Decide your calling window, calling days and holidays** (Outbound settings). The app
      never goes beyond 09:00 to 21:00 India time; you can only make it narrower.
      → [Calling rules](setup/calling-rules-india.md) · [ADR 0040](adr/0040-campaign-delivery-bulk-window-voice-only.md)
- [ ] **Choose who may approve campaigns** (`campaigns.approve`: owners and admins by default).
      A one-person company must invite a second person before its first campaign.
      → [ADR 0039](adr/0039-campaign-approval-by-a-second-person.md) · [Permissions](permissions.md)
- [ ] **Decide the safety thresholds**: auto-pause at opt-outs (default 3%) and failures (25%),
      speed and daily call caps, retries (3 attempts, 4 hours apart), journeys per contact (2),
      "contacted by any campaign in the last 7 days". → [ADR 0041](adr/0041-outbound-safety-switches.md)
- [ ] **Get campaign templates approved**: WhatsApp templates by Meta, SMS templates on the DLT
      portal (TRAI), before using them in a campaign. → [WhatsApp setup](setup/whatsapp.md)
- [ ] ⚖️ **Lawyer: what counts as a SERVICE message** (no marketing consent needed) versus
      MARKETING, and the wording of the six starter journeys in English and Hindi, before
      turning any on. → [ADR 0039](adr/0039-campaign-approval-by-a-second-person.md)
- [ ] ⚖️ **Lawyer: consent evidence for uploaded lists** (what proof is enough when importing
      contacts with a consent column). → [ADR 0018](adr/0018-csv-imports.md)
- [ ] **Promotional AI calls and SMS stay blocked** until a DND provider and a 140-series
      number are connected; decide whether you need them. → [ADR 0045](adr/0045-campaign-trade-offs.md)
- [ ] **Practise the stop buttons** before the first real campaign: "Stop all outbound" (Outbound
      settings) for your company; our staff hold the platform emergency stop.
      → [ADR 0041](adr/0041-outbound-safety-switches.md)

## 8. Documents and deadlines (Prompt 8)

- [ ] **Virus scanner (ClamAV)**: production refuses to start without it. Run the `clamav`
      container (in `docker-compose.yml`) next to the worker and set `DOCUMENT_SCANNER=clamav`,
      `CLAMAV_HOST`, `CLAMAV_PORT`. If the scanner is down, documents wait; nothing is read.
      → [Architecture: documents](architecture.md#documents-and-deadlines-prompt-8)
- [ ] **Document storage in S3 (Mumbai)**: create a private bucket with encryption on, then set
      `DOCUMENT_STORAGE=s3` and the `S3_*` keys. Production refuses local storage.
      → [ADR 0046](adr/0046-document-pipeline-order-and-quote-rule.md)
- [ ] **Signing keys**: set `EVIDENCE_SIGNING_KEY` (signs evidence packs) and
      `DOCUMENT_LINK_SECRET` (5-minute download links) to two different long random values.
      Keep `EVIDENCE_SIGNING_KEY` forever: old packs are checked with it.
      → [ADR 0048](adr/0048-signed-evidence-packs.md)
- [ ] **Sarvam Document AI** for scanned pages (`DOCUMENT_READER=sarvam`, uses `SARVAM_API_KEY`).
      Read their data terms first: they keep files about 8 days and we found no "no training"
      promise. → [Sarvam documents setup](setup/sarvam-documents.md)
- [ ] ⚖️ **Lawyer: review every legal rule** (RERA s.13, s.18, s.19; Registration Act s.23;
      TDS 194-IA / s.393 deposit and certificate; loan and rent dates). Each shows "pending legal
      review" until a lawyer signs it off; staff then set "reviewed".
      → [Legal rules](legal-rules.md)
- [ ] ⚖️ **Lawyer: the due-diligence notice** ("This shows what the documents say. It is not a
      legal opinion…") in English and Hindi, and the Aadhaar masking approach (first 8 digits
      and the QR hidden; unmasked originals deleted). → [ADR 0046](adr/0046-document-pipeline-order-and-quote-rule.md)
- [ ] **Install Tesseract on the API and worker servers** (`apt install tesseract-ocr
tesseract-ocr-eng tesseract-ocr-hin`) and set `DOCUMENT_LOCAL_OCR=tesseract`. It finds and
      blacks out Aadhaar numbers and QR codes on our own server before Sarvam sees a page;
      production refuses to start without it, and without it scans wait.
      → [ADR 0050](adr/0050-local-aadhaar-pass-before-outside-ocr.md)
- [ ] **Ask Sarvam for a written zero-retention, no-training agreement** for Document AI (they
      only ever get masked pages now, but they still keep files about 8 days by default). Keep
      the signed copy with the company records.
      → [Architecture: OCR provider](architecture.md#ocr-provider-and-personal-data)
- [ ] ⚖️ **Lawyer: the OCR provider receives masked pages** (identity cards are never sent).
      Confirm this is acceptable under the DPDP Act and Aadhaar rules and say so in the privacy
      notice. → [Architecture: OCR provider](architecture.md#ocr-provider-and-personal-data)
- [ ] **Chartered accountant: GST (18%) and TDS (2%) on brokerage** are shown as estimates only;
      confirm the rates and the new Income-tax Act 2025 names. → [Legal rules](legal-rules.md)
- [ ] **Get the `document_requested` WhatsApp template approved by Meta** (and its SMS text
      registered on DLT): "Request from customer" on a deal's checklist sends it. Until then it
      goes by email only, if the customer agreed to email.
      → [WhatsApp setup](setup/whatsapp.md)
- [ ] ⚖️ **Lawyer: how long deal documents are kept after a deal closes** (default 8 years;
      the nightly job then deletes them, keeping only a small record). Confirm against the
      Income-tax, RERA and GST record-keeping periods and the DPDP Act.
      → [Architecture: documents](architecture.md#documents-and-deadlines-prompt-8)
- [ ] **Decide document settings** (Document settings page): monthly page allowance, how long
      deal documents and identity documents are kept, whether to keep unmasked originals (needs
      a written reason), which document types buyers may ask the AI about, team reminder days.
      → [ADR 0049](adr/0049-document-trade-offs.md)
- [ ] **Turn on the "Payment reminders" journey** only after the lawyer check of Prompt 7: buyer
      payment reminders now follow each instalment's deadline, so a buyer gets each reminder
      once. → [ADR 0047](adr/0047-deadlines-are-the-one-home-for-due-dates.md)

## 9. Billing (Prompt 9)

- [ ] **Register for GST** and enter your GSTIN, legal name, address and state on the staff
      Billing page (invoices show "placeholder" until then). →
      [GST registration](https://www.gst.gov.in/)
- [ ] ⚖️ **Have the lawyer check the Refund and Cancellation Policy** (added 16 Dec 2026 for
      Razorpay's website check, marked DRAFT): cancel any time, no refund for a started period,
      wallet credit not refundable, double or wrong charges refunded within 7 working days. →
      [Refund policy page](../apps/site/src/pages/[locale]/legal/refunds.astro)
- [ ] **Razorpay website approval for eigenestate.com** (submitted 16 Dec 2026, 24 to 48 hours).
      The Razorpay account is already KYC-approved for another site; use "Generate secret" for a
      separate Eigen Estate secret, never "Rotate secret" (it would break that other site). Ask
      your CA whether Eigen Estate needs its own Razorpay account if it is a separate business. →
      [Razorpay website verification](https://razorpay.com/docs/payments/dashboard/account-settings/business-website-details/)
- [ ] **Open a Razorpay account and finish KYC**, then enter the key id, key secret and webhook
      secret on the staff Billing page (stored encrypted). →
      [Razorpay docs](https://razorpay.com/docs/payments/payment-links/)
- [ ] **Add the webhook in Razorpay** pointing at `/api/v1/public/billing/webhooks/razorpay`
      with the events `payment_link.paid`, `payment.failed` and `payment_link.expired`. →
      [Razorpay webhooks](https://razorpay.com/docs/webhooks/)
- [ ] **Razorpay test keys are on the live server (10 Dec 2026)**: payments there are test-mode
      only (no real money). In the Razorpay test dashboard add the webhook
      `https://eigenestate.com/api/v1/public/billing/webhooks/razorpay` with the same webhook
      secret, or paid test plans never start. Swap in live keys at go-live. →
      [Razorpay test mode](https://razorpay.com/docs/payments/dashboard/test-live-modes/)
- [ ] **Switch the live server to production mode** (`NODE_ENV=production` in `.env.prod`; it is
      `development` today) once live Razorpay keys are in: production mode refuses test-only
      parts such as the practice payment page. Live Razorpay keys are in since 16 Dec 2026. Production
      mode first needs a cloud key service (`MASTER_KEY_PROVIDER=kms` with `KMS_KEY_ID`), or the
      apps refuse to start: open the cloud account and tell the developer. → [Security rules](../CLAUDE.md)
- [x] **Set your real prices**: decided 16 Dec 2026, plan version 3 (Starter ₹3,999, Growth
      ₹14,999, Enterprise ₹44,999; about 60% profit after every cost). → [ADR 0094](adr/0094-plan-prices-v3-sixty-percent.md)
- [ ] **Check the rental of any new kind of phone number** before renting it for a company: the
      ₹749 a month charge is based on a local number at $2.50 a month; 1601 or 140 series numbers
      may cost more on Plivo. → [ADR 0095](adr/0095-dedicated-phone-number-charge.md)
- [ ] **Re-check the AI chat reply cost after the first 100 real chats**: plans assume about ₹4 a
      reply (an estimate); if it is higher, raise the extra-reply price or choose a cheaper chat
      model. → [ADR 0094](adr/0094-plan-prices-v3-sixty-percent.md)
- [ ] **Register for GST soon**: until then the 18% GST on foreign provider bills (Plivo, LiveKit,
      Google, Anthropic, Vultr) cannot be claimed back, which costs about 8-10 points of profit. →
      [GST registration](https://www.gst.gov.in/)
- [x] **Decide the trial**: decided 9 Dec 2026, no free trial for now; companies choose a plan
      and pay before they can use the product. → [ADR 0075](adr/0075-pay-before-access.md)
- [ ] **If you ever want a trial again**: Platform → Billing → settings, tick "Give new companies
      a free trial" (14 days, ₹500 credit). Update the website's pricing text at the same time. →
      [ADR 0075](adr/0075-pay-before-access.md)
- [ ] **Fill in your real company details for invoices** (Platform → Billing → settings): legal
      name, address and GSTIN are placeholders today, so the first real invoice would be wrong.
      Ask your CA which GST registration to use. → [ADR 0051](adr/0051-billing-design.md)
- [ ] **Try a real ₹1 test before going live**: with Razorpay live keys, sign up a new company
      and pay for a plan; check the plan starts and the invoice arrives. →
      [Razorpay payment links](https://razorpay.com/docs/payments/payment-links/)
- [ ] **Check the Sarvam agreement** covers reselling speech minutes inside your plans. →
      [Sarvam setup](setup/sarvam.md)

## 10. Support and dashboards (Prompt 10)

- [ ] **Run `pnpm help:install` once on the live database** so the 12 starter help articles
      exist, then read them and adjust the wording to your product. →
      [ADR 0055](adr/0055-support-data-model.md)
- [ ] **Choose the support email address** (for example support@ your domain) and connect an
      inbound email provider, so emails become tickets (only a local simulator exists today). →
      [Amazon SES receiving email](https://docs.aws.amazon.com/ses/latest/dg/receiving-email.html)
- [ ] **Add a Voyage AI key** (`VOYAGE_API_KEY`) for good help search; without it a simple
      local search is used. → [Voyage AI](https://docs.voyageai.com/)
- [ ] **Decide your staff roles**: who is a support lead (edits help articles, sees all queues)
      and who is a support agent. → [permissions](permissions.md)
- [ ] **Set your support hours and reply times** (`PUT /api/v1/platform/support/settings`; no
      screen yet, the defaults are Monday to Saturday, 09:30 to 18:30 India time); these are shown to customers. → [ADR 0057](adr/0057-staff-access-through-grants.md)
- [ ] ⚖️ **Lawyer check of the buyer service messages** (complaints, RERA references, refund
      wording): the system never promises refunds, but the templates should be reviewed. →
      [ADR 0059](adr/0059-service-desk-and-refunds.md)

## 11. Security, privacy, backups, monitoring and translations (Prompt 11)

- [ ] **Create the AWS KMS master key in `ap-south-1` (Mumbai)** and set `MASTER_KEY_PROVIDER=kms`
      and `KMS_KEY_ID` in production (never store `ENCRYPTION_MASTER_KEY` in production env files). →
      [Key rotation runbook](security/key-rotation.md)
- [ ] **Enable S3 cross-region backup replication (`ap-south-1` -> `ap-south-2`) with Object Lock**
      and verify `pnpm restore:check` in a monthly restore drill. →
      [Backup & restore runbook](runbooks/backup-restore.md)
- [ ] ⚖️ **Lawyer: review DPDP Act 2023 & Rules and CERT-In 6-hour / 180-day compliance items**
      (data principal rights workflow, 30-day deletion certificate, India-region log retention,
      incident response & breach notice templates). →
      [Legal rules](legal-rules.md), [Incident response](runbooks/incident-response.md)
- [ ] **Native reviewers for all 10 Indian languages** (`hi` is complete; `mr`, `gu`, `ta`, `te`,
      `kn`, `bn`, `ml`, `pa`, `or` have core strings translated and fallback to English). Review and
      approve strings on the staff Translation Review page (`/platform/translations`). →
      [ADR 0060](adr/0060-translation-adapter-and-review.md)
- [ ] **Submit Meta WhatsApp & DLT SMS templates in all 11 languages** as each regional market opens. →
      [DLT 11-language template guide](setup/dlt-templates-11-languages.md)

## 12. Voice AI quality (Prompt 12)

- [ ] **Native reviewers for regional voice objection scripts** (`prompts/advisor/v3/objections/*.json`;
      `en` and `hi` are complete, 9 regional languages are drafted and marked `needs-review`). →
      [ADR 0061](adr/0061-voice-quality-and-briefing.md)
- [ ] **Run `pnpm eval:voice` with real `ANTHROPIC_API_KEY` and `SARVAM_API_KEY`** before live voice
      traffic to measure real-provider latency against the 800 ms p50 target.
- [ ] **Background voice removal on LiveKit (off by default)**: on 10 Dec the "voices" filter
      turned a phone caller into silence for a whole call, so calls now hear the caller as the line
      carries them. Only try `VOICE_NOISE_FILTER=noise` after a few clean test calls, and check
      that your LiveKit plan includes "enhanced noise cancellation" and its price per minute. →
      [LiveKit noise cancellation](https://docs.livekit.io/home/cloud/noise-cancellation/)
- [ ] **If the first words of a call are lost again, ask Plivo**: on 10 Dec Plivo's own record
      showed the same answer time as ours and the AI spoke 1.4 s later; if a caller still hears
      the AI late, send Plivo support the call IDs from Plivo console > Zentrunk > Calls. →
      [Plivo support](https://support.plivo.com/)
- [ ] **Put real team members on the AI call transfer list** (Voice settings → transfer list,
      with their phone and working hours): until someone real is on it, the AI never offers to
      connect a caller and books a call back from the team instead; the seeded "Sales desk (demo)"
      entry never counts. → [Voice settings](http://localhost:5173/voice/settings)
- [ ] **Test AI calls to every mobile operator before going live** (Airtel, Jio, Vi, BSNL): on
      10 Dec calls through Plivo to an Airtel phone worked, while calls to another operator
      connected up to 30 s late with the caller's voice missing. Ask Plivo to fix the route for
      any operator that fails, or use a second provider for it. →
      [Plivo support](https://support.plivo.com/)
- [ ] **Test a few real calls in noisy places** (TV on, people talking, street) and listen to the
      transcripts in Calls. → [Voice experiments #19](voice/experiments.md)
- [ ] **Choose your company's main call voice** in Settings > Voice for the language most calls
      start in (Shubh for a man, Simran or Ishita for a woman: they speak English and Hindi), then
      make one test call switching English → Hindi and check you hear the same person throughout.
      → [ADR 0071](adr/0071-one-voice-per-call.md)
- [ ] **⚖️ Lawyer check of "Leads we add are consented"**: the confirmation an owner ticks in CRM
      settings > Contact rules, and whether bought or portal leads may use it. Off by default; turn
      it on only for companies whose leads really agreed. → [ADR 0072](adr/0072-leads-we-add-are-consented.md)
- [ ] **Turn on "Buyer deadline reminders"** in Journeys when you want buyers emailed before their
      TDS, registration, loan, possession and rent dates (instalments stay with Payment reminders).
      → [ADR 0073](adr/0073-buyer-deadline-reminders.md)
- [ ] **🧾 Accountant check of the buyer deadline wording** (especially TDS deposit and TDS
      certificate) in `packages/shared/src/campaigns/buyer-deadlines.ts`. →
      [ADR 0073](adr/0073-buyer-deadline-reminders.md)
- [ ] **Later: buyer deadline reminders on WhatsApp**: submit the four `deadline_due_*` templates
      to Meta, and once approved add WhatsApp to the journey's send steps. →
      [ADR 0073](adr/0073-buyer-deadline-reminders.md)
- [ ] **Re-upload any document whose page says "stored file is missing"** (delete it first): its
      files were removed outside the app, so only its text is left. → [All documents](guide/app-tour.md)
- [ ] **Connect a DND (do-not-disturb) checking provider**: until then marketing calls and SMS
      stay blocked even with consent; service calls about the buyer's own enquiry are allowed. →
      [Calling rules](setup/calling-rules-india.md)
- [ ] **Delete the old "eigen-voice" agent in the LiveKit Cloud dashboard**: it used to pick up
      calls meant for this computer and crash. → [LiveKit dashboard](https://cloud.livekit.io/)
- [ ] **Turn on billing for the Gemini API key**: the free tier allows about 20 requests a day and
      15 a minute per model, far too few for calls (10 Dec: one call ran out mid-call and the
      caller was handed to a person twice). → [Gemini billing](https://ai.google.dev/gemini-api/docs/billing)
- [ ] **Check the voice model setting on the server**: in `/opt/eigen/.env.prod`, remove
      `VOICE_GEMINI_MODEL=gemini-2.5-flash-lite` if it is there (Google no longer offers that model
      to new keys); the default is now `gemini-3.1-flash-lite` (cheaper, ADR 0079). → [Gemini models](https://ai.google.dev/gemini-api/docs/models)

- [ ] **Decide when to try the new call opening** ("Are you still looking?" instead of "Is this a good
      time to talk?"), half and half. It is built and off; it needs prompt v25 live and Gemini
      credit first. To start, put the company's id in `VOICE_OPENING_TEST_ORGS` on the server. →
      [ADR 0097](adr/0097-two-call-openings-half-and-half.md)

- [x] **Decide whether prompt v26 goes live** (honest handovers: "our founder can't join, I'll pass
      your request on" instead of "connecting you to a team member"). Owner said yes on 25 December;
      it is built on v25, so v25 went live with it. The replay test passed (no saved cases yet). →
      [ADR 0098](adr/0098-honest-handovers.md)
- [ ] **Make one test transfer with Radhe**: on 25 December the transfer rang Radhe for 12 seconds,
      then a second transfer (started because the caller spoke while it rang) cut it off; v26 fixes
      that. An answered transfer has never been tried: call the advisor, ask for a person once, stay
      quiet, and have Radhe answer (they hear a short summary, then join you). →
      [ADR 0098](adr/0098-honest-handovers.md)

## 11B. Public marketing website (`apps/site`)

- [ ] **Set real pricing** in `apps/site/src/config/site.ts` (`PRICING_CONFIG`) to match the final
      `billing_plans` catalogue and remove the `isPlaceholder` banner.
- [ ] **Final copy review** of all English pages in `apps/site/src/i18n/en.ts` and
      `apps/site/src/content/home.en.ts` (the public website is English only).
- [ ] **Add the website to Google Search Console** (free): sign in with your Google account, add
      `eigenestate.com`, prove you own it with the DNS record it shows, then submit
      `https://eigenestate.com/sitemap.xml`. It tells you whether Google lists your pages and
      what people search to find you. → [Search Console](https://search.google.com/search-console)
- [ ] **Real testimonials & customer logos only with written permission**: replace the empty
      placeholder slots on the Home page only after obtaining written approval from real customers.
- [ ] **Choose and configure the marketing domain** (e.g. `eigenestate.com` / `www.eigenestate.com` for
      `apps/site` and `app.eigenestate.com` for `apps/web`) in `infra/terraform/site.tf` and DNS.
- [ ] **⚖️ Lawyer-approved legal pages**: replace the DRAFT Privacy Notice, Terms of Service,
      Grievance Officer details, and Cookie Notice in `apps/site/src/pages/[locale]/legal/` and
      `docs/legal/`.
- [ ] **Create the production "Eigen Estate" company & site key**: follow
      [`docs/runbooks/first-deploy.md`](runbooks/first-deploy.md) so the Book a Demo form and AI
      chat widget point to the live `PUBLIC_SITE_KEY`.

### New home page (landing page build)

- [ ] **Put your real prices on the home page**: the three plan cards show "[YOUR PRICE]" until you
      set the final figures in `PRICING_CONFIG` in `apps/site/src/config/site.ts` and switch
      `isPlaceholder` off (the Pricing page reads the same file). Guide: [README, Marketing
      website](../README.md#marketing-website-appssite).
- [ ] **Make the "Hear the advisor" voice samples**: add your Sarvam key as `SARVAM_API_KEY` in
      `.env` yourself (never paste it in chat), then run `pnpm site:voices` and commit
      `apps/site/public/voices/`. Until then the four buttons say "Sample coming soon". Guide:
      [README, Marketing website](../README.md#marketing-website-appssite).
- [ ] **Native-speaker check of the sample lines**: have a Hindi, a Marathi and a Tamil speaker read
      `apps/site/src/content/voice-samples.json` before you generate the samples.
- [ ] **Check the home page text**: every word is in `apps/site/src/content/home.en.ts` (English
      only, by your choice; `/hi` now opens the English home page).
- [ ] **Decide the contact email shown on the site**: the footer and demo band show
      `badalkumar@eigenestate.com`; change `footer.email` in `home.en.ts` and the i18n files if you
      want a team address instead.
- [ ] **⚖️ Final legal pages before launch**: the Privacy, Terms, Grievance Officer and Cookie pages
      keep their DRAFT banner until a lawyer replaces the text (same item as above, now also linked
      from the new footer on every page).

### Google sign-in only (ADR 0063)

- [ ] **Create the Google OAuth client**: Google Cloud project, consent screen (scopes `openid`,
      `email`, `profile`; published), a "Web application" client with the redirect URI
      `<APP_BASE_URL>/api/v1/auth/google/callback` for each environment. Guide:
      [Google sign-in setup](setup/google-sign-in.md).
- [ ] **Add the Google keys to `.env` yourself**: `GOOGLE_SIGNIN_PROVIDER=google`,
      `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (never paste them in chat). Production will not
      start without them. Guide: [Google sign-in setup](setup/google-sign-in.md).
- [ ] **⚖️ Privacy Notice mentions Google sign-in**: ask the lawyer to add that we receive your
      name, email and Google account id from Google when you sign in. → [Privacy Notice
      (draft)](legal/privacy.md)
- [ ] **Decide: people without a Google account**: today everyone needs one (Gmail or Google
      Workspace). Tell customers and partners before launch, or ask for another sign-in method
      later. → [ADR 0063](adr/0063-google-sign-in-only.md)

### "Try the demo" button

- [ ] **Keep `ENABLE_DEMO_LOGIN=false` on every real server**: the button signs anyone in as the
      fake demo owner. Production refuses to start with it on; staging must keep it off too.
      → [.env.example](../.env.example)

### Terms and Privacy links on sign-up

- [ ] **Set `WEBSITE_URL` on the server** if the public website is not at `https://eigenestate.com`:
      the sign-up page links to `<WEBSITE_URL>/en/legal/terms` and `/en/legal/privacy` (the DRAFT
      pages until the lawyer's text replaces them). → [.env.example](../.env.example)

### App screens in English only (ADR 0064)

- [ ] **Confirm: team screens stay English only**: the app no longer offers a screen language;
      buyers still get messages and AI calls in their own language. Say if you later want Hindi
      screens back for your team. → [ADR 0064](adr/0064-app-screens-english-only.md)

### App repair and polish (QA, `phase-fix-qa`)

- [ ] **Try "Talk to the advisor" with your microphone** (Calls > Talk to the advisor, How:
      Microphone; allow the microphone when the browser asks). Text mode is tested; your own
      voice is not. → [README: try the voice advisor](../README.md#12-try-the-voice-advisor-no-phone-or-speech-account-needed)
- [ ] **Download the voice models once on every computer or server that runs calls**:
      `pnpm voice:download-files` (without them calls still work, but turn-taking is by pauses
      only). → [LiveKit setup](setup/livekit.md)
- [ ] **Decide the speech-to-text model**: calls now use Sarvam `saaras:v4` (needed for project
      and place names); check its price per minute on your Sarvam plan. →
      [Sarvam setup](setup/sarvam.md#get-a-key)
- [ ] **Keep `ENABLE_DEMO_LOGIN=false` everywhere except your own computer.** The app refuses to
      start with it on in production, but a staging server could still let anyone in. →
      [Before go-live](#6-before-go-live)
- [ ] **Look at the app audit report after each big change** (`pnpm audit:app`, then open
      `docs/qa/index.html`); CI now fails when it finds a problem. →
      [QA report](qa/audit-report.md)

### Advisor sounds more natural (prompt v2)

- [ ] **Chat with the advisor and say if it still sounds robotic** (Advisor > Playground, in
      English and Hinglish). The new style is prompt v2; going back to v1 is a one-line change.
      → [ADR 0065](adr/0065-advisor-prompt-v2-natural-style.md)
- [ ] **Native speakers to review warmer call phrases for the 9 regional languages** (only English
      and Hindi were rewritten: `prompts/advisor/v3/voice/phrases/*.json` and `fillers/`). →
      [ADR 0065](adr/0065-advisor-prompt-v2-natural-style.md)
- [ ] **Make a test call in English and in Hindi and say if it still sounds like reading** (prompt
      v3: spoken Hinglish, rounded prices, the price note once per call, invites to a site visit).
      Going back is a one-line change. → [ADR 0068](adr/0068-calls-that-talk-not-read.md)
- [ ] ⚖️ **Ask your lawyer whether saying "prices are indicative" once per call is enough** (chat
      still says it with every price). → [ADR 0068](adr/0068-calls-that-talk-not-read.md)
- [ ] **Try Plivo Koyal voices on a real call and choose Koyal or Sarvam** (Voice settings, voices
      starting with `koyal_`; Koyal starts speaking faster and one Hindi voice can do English too).
      → [Plivo setup: Koyal voices](setup/plivo.md#4-koyal-voices-optional)
- [ ] **Check the Koyal price and upgrade the Plivo trial before it ends** (Koyal stops with the
      trial; listed at ₹0.65 per minute). → [ADR 0069](adr/0069-plivo-koyal-voices.md)
- [ ] ⚖️ **Add Plivo text-to-speech to your list of data processors** (what the advisor says on
      calls is sent to Plivo to be spoken, as it is to Sarvam). → [ADR 0069](adr/0069-plivo-koyal-voices.md)
- [ ] **Decide whether your AI calls may talk about projects and prices**: by default (ADR 0079)
      the AI only takes the buyer's requirement and books your team's call; turn on "The AI may
      talk about projects, prices and homes on calls" in Voice settings when you want it to
      suggest homes (needs projects with correct cities and prices). → [Voice settings](../apps/web/src/pages/voice/VoiceSettingsPage.tsx)
- [ ] **Check the real cost of a call once a week**: compare the Calls page cost with the Google
      AI Studio and Sarvam bills; cut costs further by self-hosting LiveKit (Cloud adds about
      ₹2.5 a call past the free minutes) and choosing Sarvam's Bulbul V4 Flash voice. → [Gemini pricing](https://aistudio.google.com/docs/pricing)
- [ ] **Decide whether to pay for a larger AI model**: with only a Gemini key the advisor uses
      `gemini-3.5-flash-lite`, which is cheap but writes flatter replies. A larger model sounds
      more human and costs more per conversation (`ADVISOR_MODEL` and `ADVISOR_EFFORT` in `.env`). → [ADR 0065](adr/0065-advisor-prompt-v2-natural-style.md)
- [ ] **Press Play sample for every language in Voice settings** (with your Sarvam key): calls
      now use Bulbul v4 Flash voices for 7 languages. If a voice sounds wrong or fails, pick
      another one; the older v3 voices are at the end of each list. → [ADR 0066](adr/0066-sarvam-bulbul-v4-flash-voices.md)
- [ ] **Restart the voice agent after updating** (`pnpm voice:dev` locally, or redeploy it), then
      make a test call: an agent that is still running keeps the old voice and the old
      sentence-by-sentence speech. → [ADR 0066](adr/0066-sarvam-bulbul-v4-flash-voices.md#addendum-7-dec-2026-speech-that-flows)
- [ ] **Make a test call after the 10 Dec quicker-turns update** and say whether the advisor now
      answers quickly enough without cutting you off mid-sentence, and whether it still mishears
      background noise as words. → [Experiment 33](voice/experiments.md)
- [ ] **Test talking over the advisor**: say "yes, yes" while it speaks (it should carry on),
      then cut it off with a real question (it should answer you, then repeat what you missed if
      it matters). → [Experiment 34](voice/experiments.md)
- [ ] **Turn off `DEV_CALLS_ANY_HOUR` before running the tests on your computer**: with it on in
      `.env`, the consent test fails because test calls ignore the 09:00 to 21:00 window
      (production refuses it anyway). → [Calling rules](setup/calling-rules-india.md)
- [ ] **Have a native speaker check the polite goodbye for abusive callers** in each language
      (`abuseGoodbye` in `prompts/advisor/v14/voice/phrases/`), and tell us any abusive word
      callers use that the advisor did not catch. → [Experiment 35](voice/experiments.md)
- [ ] **Have a native speaker check the two "can't hear you" lines** in each language
      (`notHeard` "Yes, I'm here." and `notHeardAgain` in `prompts/advisor/v15/voice/phrases/`):
      said when a caller speaks but no words come through. → [Experiment 38](voice/experiments.md)
- [ ] **Fill in "Cities we work in"** (AI advisor → Settings) for each company: asked where the
      properties are, the advisor names only those cities (PinClick: Bengaluru, set 10 Dec). →
      [Advisor settings](architecture.md)
- [ ] **Check the projects added from your lead lists** (Properties): imports and the 11 Dec
      PinClick clean-up add projects by name only; fix spelling (callers hear the name as typed)
      and add their details. → [ADR 0084](adr/0084-import-project-column.md)
- [ ] ⚖️ **Ask a lawyer about recording calls without saying so on the call**: PinClick records
      calls with the opening's "this call may be recorded" turned off (your decision, 10 Dec: the
      people you call have already consented). Ask whether that consent (the enquiry form, the
      privacy notice) covers call recording under the DPDP Act, and add a line about recording
      there if it does not. → [ADR 0083](adr/0083-recording-notice-company-setting.md)
- [ ] **Top up the Gemini credit (urgent, 19 December)**: the prepaid credit ran out and the server
      has no backup model, so the advisor cannot answer until it is paid. Turn on automatic top-up
      if it is offered. → [AI Studio billing](https://aistudio.google.com/billing)
- [ ] **Make a second Gemini API key for testing**: your computer and the server use the same key,
      so test calls, simulations and evaluations are on the same bill as real calls (on 19 December
      they used up its credit). Make it in a separate project with its own billing. Put the new
      key in `.env` on your computer only, keep the current one on the server. → [Google AI Studio keys](https://aistudio.google.com/apikey)
- [ ] **Turn on billing for the new Gemini test key's project**: the key you gave on 21 December is
      on the free tier (15 requests a minute), so the v24 against v25 comparison stopped after a few
      calls. Billing on that project (separate from the server's) lets it finish. → [AI Studio billing](https://aistudio.google.com/billing)
- [ ] **Decide on LiveKit's barge-in model**: it tells "haan ji" from a real interruption, but needs a
      paid LiveKit plan or hosting the voice agent on LiveKit Cloud (the free quota ran out). Then set
      `VOICE_INTERRUPTION=adaptive`. → [experiments #73](voice/experiments.md)
- [ ] **Decide whether prompt v25 goes live**: listen to a few test calls after the measurements and
      the replay test. → [ADR 0096](adr/0096-call-tracking-and-short-phone-prompt.md)
- [ ] **Check the Bulbul v4 Flash price** on Sarvam's pricing page against your plan (we only
      know the v3 price). → [Sarvam setup](setup/sarvam.md#cost-checked-5-december-2026)
- [ ] **Make the apology recordings and website voice samples again** with the new voices
      (`uv run python -m eigen_voice.make_apology` and `make_site_samples` in `apps/voice-agent`).
      → [Sarvam setup](setup/sarvam.md#apology-recordings)

### Voice Tuning Lab (`phase-voice-tuning`)

- [ ] **Set `ANTHROPIC_API_KEY` in `.env` if you want Claude voice turns & prompt caching**
      measured live (currently only Gemini and Sarvam/Koyal are measured). →
      [Voice research](voice/research.md)
- [ ] **Confirm LiveKit Cloud India region (`India South`)** and add a **Plivo India test
      number** for end-to-end PSTN caller-bot latency checks. → [LiveKit setup](setup/livekit.md)
- [ ] **Have native-speaker raters score candidate voices** on `/platform/voice-lab` for each
      launch language (naturalness, clarity, warmth, trust 1–5) to pick final defaults. →
      [Voice listening](voice/listening.md)
- [ ] **Male voices outside Hindi**: Hindi call lines switch to the male form for a male voice;
      Marathi, Gujarati and Punjabi lines are still written as a woman speaks. Pick female voices
      for those languages, or have a native speaker write male lines first. →
      [Voice phrases](../prompts/advisor/v5/voice/phrases/)
- [ ] **Decide on a paid LiveKit Cloud plan** so "adaptive interruption" works again: it tells a
      caller's "hmm"/"जी" apart from a real interruption. The free quota ran out on 8 Dec; until
      then the agent uses a simpler rule (0.8 s and two words). →
      [LiveKit pricing](https://livekit.io/pricing)
- [ ] **Listen to a few real lead calls with prompt v5** (ADR 0076): check the advisor asks "is
      this a good time?", then location, configuration, ready or under construction, budget and
      self use or investment, and that the contact page shows what it saved. →
      [ADR 0076](adr/0076-call-requirements-like-the-sales-team.md)
- [ ] **Set up who gets callbacks** (CRM settings → Lead assignment): a callback goes to the
      contact's owner, else to whoever your rules pick, else to the first owner or admin. →
      [ADR 0078](adr/0078-qualify-then-callback-at-the-buyers-time.md)
- [ ] **Ask your agents to watch their bell for "Call back ..." and call on time**: they get a
      reminder 10 minutes before, and you (owners and admins) get "Missed callback" if it is still
      open 30 minutes after. Mark the task done after calling. →
      [ADR 0078](adr/0078-qualify-then-callback-at-the-buyers-time.md)
- [ ] **Listen to a few real lead calls with prompt v6**: check the advisor asks "When are you
      free?", repeats the time back, never suggests a time itself and does not push a site
      visit. → [ADR 0078](adr/0078-qualify-then-callback-at-the-buyers-time.md)
- [ ] ⚖️ **Ask a lawyer whether a "qualify and schedule a callback" call to someone who filled an
      enquiry form counts as a TRAI service call**, how long that consent lasts, and whether AI
      calling must be declared to your telecom operator (TRAI, September 2026). →
      [ADR 0078](adr/0078-qualify-then-callback-at-the-buyers-time.md)
- [ ] **Fix any 4.5 BHK homes saved as "5+ BHK"** before 9 Dec (units and enquiries): the app
      had no 4.5 BHK until then. → [ADR 0077](adr/0077-configurations-as-the-market-says-them.md)
- [ ] **Set "Address as" (Sir / Ma'am) for your important existing contacts** on each contact
      page, so the first AI call greets them right; otherwise it says "<name> ji" until it hears
      it. → [ADR 0076](adr/0076-call-requirements-like-the-sales-team.md)
- [ ] **Test an AI call to an iPhone with Screen Unknown Callers on, a Pixel with Call Screen, and
      an Android phone with Truecaller Assistant on, before going live**, to confirm the AI
      introduces itself once, waits quietly, and starts the normal opening when a person answers. →
      [ADR 0081](adr/0081-call-screening-assistants.md)
- [ ] **Have a native speaker write lead-call openings for Marathi, Gujarati and other
      languages** (today only English and Hindi ask "is this a good time?"). →
      [Voice phrases](../prompts/advisor/v5/voice/phrases/)
- [ ] ⚖️ **Collect written consent before adding any real call recordings** to
      `fixtures/voice-corpus/consented-real/` (never commit customer audio). →
      [Consented real corpus README](../fixtures/voice-corpus/consented-real/README.md)
- [ ] ⚖️ **Verify paid-API no-training and data-retention terms** with your lawyer for all voice
      and AI processors (**Sarvam**, **Plivo**, **LiveKit India South**, **Google Gemini**, and
      **Anthropic** if enabled) and update the DPDP processor list in the Privacy Notice. →
      [Privacy Notice DRAFT](legal/privacy.md)

## After launch (trimmed for the deadline)

Not built now so the core can ship on time; the details are in [later.md](later.md).

- [ ] Real SES inbound email adapter, the staff screen for new legal rule versions, two extra
      browser tests (Prompt 8).
- [ ] ICS calendar feed, second-reviewer setting, editable checklist templates, brokerage
      dashboard export (Prompt 9).
- [ ] Billing worker "runs twice" test and full billing browser test, real Razorpay sandbox
      test, per-channel message prices (Prompt 9 billing).
- [ ] Stripe, e-invoice (IRN) adapter, coupons, two-admin refund approval, advanced revenue
      metrics, TDS certificates for our own fees (Prompt 10).
- [ ] Public status page and subscriptions, announcements, feature-request board, booking
      video-call slots (Prompt 11).
- [ ] Support: real inbound email adapter, WhatsApp messaging-limit alert, 20 support evals,
      support browser tests (Prompt 10, see later.md).
