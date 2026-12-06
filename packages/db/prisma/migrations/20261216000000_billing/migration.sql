-- Billing (Prompt 9): plans, subscriptions, entitlements, usage, wallet, GST invoices, payments.
-- Money is integer paise (BIGINT) with a currency code. See ADR 0051-0054.

-- CreateEnum
CREATE TYPE "BillingStatus" AS ENUM ('TRIALING', 'ACTIVE', 'PAST_DUE', 'RESTRICTED', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "BillingInterval" AS ENUM ('MONTHLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "BillingMeter" AS ENUM ('AI_TURNS', 'VOICE_MINUTES', 'DOCUMENT_PAGES', 'CAMPAIGN_SENDS');

-- CreateEnum
CREATE TYPE "WalletEntryKind" AS ENUM ('CREDIT', 'DEBIT');

-- CreateEnum
CREATE TYPE "InvoiceKind" AS ENUM ('INVOICE', 'CREDIT_NOTE');

-- CreateEnum
CREATE TYPE "InvoicePurpose" AS ENUM ('PLAN', 'WALLET_TOPUP', 'CREDIT');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('ISSUED', 'PAID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "BillingPaymentPurpose" AS ENUM ('INVOICE', 'TOPUP');

-- CreateEnum
CREATE TYPE "BillingPaymentStatus" AS ENUM ('CREATED', 'PAID', 'FAILED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "BillingProvider" AS ENUM ('RAZORPAY', 'FAKE');

-- CreateEnum
CREATE TYPE "BillingWebhookStatus" AS ENUM ('RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED');

-- CreateTable
CREATE TABLE "billing_plans" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "name" JSONB NOT NULL,
    "monthly_price_minor" BIGINT NOT NULL,
    "yearly_price_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "included_seats" INTEGER NOT NULL,
    "extra_seat_minor" BIGINT NOT NULL DEFAULT 0,
    "allowances" JSONB NOT NULL,
    "overage_rates" JSONB NOT NULL,
    "features" JSONB NOT NULL,
    "trial_days" INTEGER NOT NULL DEFAULT 0,
    "is_public" BOOLEAN NOT NULL DEFAULT true,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_billing_config" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "legal_name" TEXT NOT NULL DEFAULT 'Eigen Estate (placeholder legal name)',
    "gstin" TEXT,
    "state_code" TEXT NOT NULL DEFAULT '29',
    "address" TEXT NOT NULL DEFAULT 'Placeholder address, Bengaluru',
    "email" TEXT NOT NULL DEFAULT 'billing@example.com',
    "sac" TEXT NOT NULL DEFAULT '998315',
    "gst_rate_bp" INTEGER NOT NULL DEFAULT 1800,
    "provider" "BillingProvider" NOT NULL DEFAULT 'FAKE',
    "razorpay_key_id" TEXT,
    "razorpay_key_secret_enc" TEXT,
    "razorpay_webhook_secret_enc" TEXT,
    "low_balance_minor" BIGINT NOT NULL DEFAULT 50000,
    "grace_credit_minor" BIGINT NOT NULL DEFAULT 20000,
    "grace_days" INTEGER NOT NULL DEFAULT 7,
    "trial_credit_minor" BIGINT NOT NULL DEFAULT 50000,
    "invoice_prefix" TEXT NOT NULL DEFAULT 'EE',
    "credit_note_prefix" TEXT NOT NULL DEFAULT 'CN',
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_billing_config_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_accounts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "status" "BillingStatus" NOT NULL DEFAULT 'TRIALING',
    "status_reason" TEXT,
    "plan_id" UUID NOT NULL,
    "interval" "BillingInterval" NOT NULL DEFAULT 'MONTHLY',
    "next_plan_id" UUID,
    "next_interval" "BillingInterval",
    "trial_ends_at" TIMESTAMPTZ(3),
    "period_start" DATE,
    "period_end" DATE,
    "past_due_since" DATE,
    "restricted_at" TIMESTAMPTZ(3),
    "suspended_at" TIMESTAMPTZ(3),
    "legal_name" TEXT,
    "gstin" TEXT,
    "state_code" TEXT,
    "address" TEXT,
    "billing_email" TEXT,
    "low_balance_alert_at" TIMESTAMPTZ(3),
    "wallet_empty_alert_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "usage_records" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "meter" "BillingMeter" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "cost_minor" BIGINT NOT NULL DEFAULT 0,
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "period" TEXT NOT NULL,
    "source_event_id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usage_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallet_entries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "kind" "WalletEntryKind" NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "reason" TEXT NOT NULL,
    "source_type" TEXT NOT NULL,
    "source_id" TEXT NOT NULL,
    "note" TEXT,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wallet_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "kind" "InvoiceKind" NOT NULL DEFAULT 'INVOICE',
    "purpose" "InvoicePurpose" NOT NULL,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'ISSUED',
    "number" TEXT NOT NULL,
    "financial_year" TEXT NOT NULL,
    "issue_date" DATE NOT NULL,
    "due_date" DATE NOT NULL,
    "period_start" DATE,
    "period_end" DATE,
    "supplier" JSONB NOT NULL,
    "customer" JSONB NOT NULL,
    "place_of_supply" TEXT NOT NULL,
    "b2b" BOOLEAN NOT NULL,
    "lines" JSONB NOT NULL,
    "subtotal_minor" BIGINT NOT NULL,
    "cgst_minor" BIGINT NOT NULL DEFAULT 0,
    "sgst_minor" BIGINT NOT NULL DEFAULT 0,
    "igst_minor" BIGINT NOT NULL DEFAULT 0,
    "total_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "amount_in_words" TEXT NOT NULL,
    "paid_minor" BIGINT NOT NULL DEFAULT 0,
    "tds_minor" BIGINT NOT NULL DEFAULT 0,
    "credited_minor" BIGINT NOT NULL DEFAULT 0,
    "paid_at" TIMESTAMPTZ(3),
    "plan_id" UUID,
    "credit_note_for_id" UUID,
    "reason" TEXT,
    "pdf_key" TEXT,
    "pdf_sent_at" TIMESTAMPTZ(3),
    "reminders_sent" INTEGER NOT NULL DEFAULT 0,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_payments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "invoice_id" UUID,
    "purpose" "BillingPaymentPurpose" NOT NULL,
    "provider" "BillingProvider" NOT NULL,
    "status" "BillingPaymentStatus" NOT NULL DEFAULT 'CREATED',
    "amount_minor" BIGINT NOT NULL,
    "wallet_credit_minor" BIGINT NOT NULL DEFAULT 0,
    "tds_minor" BIGINT NOT NULL DEFAULT 0,
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "idempotency_key" TEXT NOT NULL,
    "provider_link_id" TEXT,
    "provider_payment_id" TEXT,
    "link_url" TEXT,
    "failure_reason" TEXT,
    "last_event_at" TIMESTAMPTZ(3),
    "paid_at" TIMESTAMPTZ(3),
    "manual" BOOLEAN NOT NULL DEFAULT false,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_number_series" (
    "key" TEXT NOT NULL,
    "last_number" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_number_series_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "billing_webhook_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "provider" "BillingProvider" NOT NULL,
    "event_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "signature_valid" BOOLEAN NOT NULL,
    "raw_body" TEXT NOT NULL,
    "status" "BillingWebhookStatus" NOT NULL DEFAULT 'RECEIVED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "organization_id" UUID,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "billing_plans_code_version_key" ON "billing_plans"("code", "version");

-- CreateIndex
CREATE UNIQUE INDEX "billing_accounts_organization_id_key" ON "billing_accounts"("organization_id");

-- CreateIndex
CREATE INDEX "billing_accounts_organization_id_idx" ON "billing_accounts"("organization_id");

-- CreateIndex
CREATE INDEX "usage_records_organization_id_period_meter_idx" ON "usage_records"("organization_id", "period", "meter");

-- CreateIndex
CREATE UNIQUE INDEX "usage_records_organization_id_source_event_id_meter_key" ON "usage_records"("organization_id", "source_event_id", "meter");

-- CreateIndex
CREATE INDEX "wallet_entries_organization_id_created_at_idx" ON "wallet_entries"("organization_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "wallet_entries_organization_id_source_type_source_id_kind_key" ON "wallet_entries"("organization_id", "source_type", "source_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_number_key" ON "invoices"("number");

-- CreateIndex
CREATE INDEX "invoices_organization_id_issue_date_idx" ON "invoices"("organization_id", "issue_date");

-- CreateIndex
CREATE UNIQUE INDEX "billing_payments_idempotency_key_key" ON "billing_payments"("idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "billing_payments_provider_link_id_key" ON "billing_payments"("provider_link_id");

-- CreateIndex
CREATE UNIQUE INDEX "billing_payments_provider_payment_id_key" ON "billing_payments"("provider_payment_id");

-- CreateIndex
CREATE INDEX "billing_payments_organization_id_idx" ON "billing_payments"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "billing_webhook_events_provider_event_id_key" ON "billing_webhook_events"("provider", "event_id");

-- ---------------------------------------------------------------------------------- checks
ALTER TABLE billing_plans ADD CONSTRAINT billing_plans_money_check
  CHECK (monthly_price_minor >= 0 AND yearly_price_minor >= 0 AND extra_seat_minor >= 0
         AND included_seats >= 0 AND trial_days >= 0 AND version >= 1);
ALTER TABLE platform_billing_config ADD CONSTRAINT platform_billing_config_one_row CHECK (id = 1);
ALTER TABLE platform_billing_config ADD CONSTRAINT platform_billing_config_values_check
  CHECK (gst_rate_bp BETWEEN 0 AND 10000 AND low_balance_minor >= 0 AND grace_credit_minor >= 0
         AND grace_days BETWEEN 0 AND 60 AND state_code ~ '^[0-9]{2}$'
         AND char_length(invoice_prefix) BETWEEN 1 AND 3 AND char_length(credit_note_prefix) BETWEEN 1 AND 3);
ALTER TABLE billing_accounts ADD CONSTRAINT billing_accounts_state_check
  CHECK (state_code IS NULL OR state_code ~ '^[0-9]{2}$');
ALTER TABLE billing_accounts ADD CONSTRAINT billing_accounts_gstin_check
  CHECK (gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z0-9]{13}$');
ALTER TABLE usage_records ADD CONSTRAINT usage_records_values_check
  CHECK (quantity >= 0 AND cost_minor >= 0 AND period ~ '^[0-9]{4}-[0-9]{2}$');
ALTER TABLE wallet_entries ADD CONSTRAINT wallet_entries_amount_check CHECK (amount_minor > 0);
ALTER TABLE invoices ADD CONSTRAINT invoices_number_check CHECK (char_length(number) BETWEEN 1 AND 16);
ALTER TABLE invoices ADD CONSTRAINT invoices_money_check
  CHECK (subtotal_minor >= 0 AND cgst_minor >= 0 AND sgst_minor >= 0 AND igst_minor >= 0
         AND total_minor = subtotal_minor + cgst_minor + sgst_minor + igst_minor
         AND paid_minor >= 0 AND tds_minor >= 0 AND credited_minor >= 0);
ALTER TABLE invoices ADD CONSTRAINT invoices_credit_note_check
  CHECK ((kind = 'CREDIT_NOTE') = (credit_note_for_id IS NOT NULL));
ALTER TABLE billing_payments ADD CONSTRAINT billing_payments_money_check
  CHECK (amount_minor > 0 AND wallet_credit_minor >= 0 AND tds_minor >= 0);

-- ---------------------------------------------------------------------------------- keys
ALTER TABLE billing_accounts ADD FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE billing_accounts ADD FOREIGN KEY (plan_id) REFERENCES billing_plans(id);
ALTER TABLE billing_accounts ADD FOREIGN KEY (next_plan_id) REFERENCES billing_plans(id);
ALTER TABLE usage_records ADD FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE wallet_entries ADD FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE invoices ADD FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE invoices ADD FOREIGN KEY (credit_note_for_id) REFERENCES invoices(id);
ALTER TABLE billing_payments ADD FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE billing_payments ADD FOREIGN KEY (invoice_id) REFERENCES invoices(id);

-- ------------------------------------------------------------- the wallet ledger is immutable
-- No one changes or removes an entry (not even the table owner). The only exception: the rows go
-- with their company when the whole company is deleted (cascade).
CREATE FUNCTION wallet_entries_immutable() RETURNS trigger
  LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM organizations o WHERE o.id = OLD.organization_id) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'wallet entries cannot be changed or deleted' USING ERRCODE = 'check_violation';
  END $$;
CREATE TRIGGER wallet_entries_no_update BEFORE UPDATE OR DELETE ON wallet_entries
  FOR EACH ROW EXECUTE FUNCTION wallet_entries_immutable();

-- An issued invoice keeps its number, parties, lines and amounts for ever (only payment state,
-- the PDF and reminders move). Corrections are credit notes.
CREATE FUNCTION invoices_fixed_contents() RETURNS trigger
  LANGUAGE plpgsql AS $$
  BEGIN
    IF NEW.number IS DISTINCT FROM OLD.number OR NEW.kind IS DISTINCT FROM OLD.kind
       OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
       OR NEW.financial_year IS DISTINCT FROM OLD.financial_year
       OR NEW.issue_date IS DISTINCT FROM OLD.issue_date OR NEW.supplier IS DISTINCT FROM OLD.supplier
       OR NEW.customer IS DISTINCT FROM OLD.customer OR NEW.lines IS DISTINCT FROM OLD.lines
       OR NEW.place_of_supply IS DISTINCT FROM OLD.place_of_supply
       OR NEW.subtotal_minor IS DISTINCT FROM OLD.subtotal_minor
       OR NEW.cgst_minor IS DISTINCT FROM OLD.cgst_minor OR NEW.sgst_minor IS DISTINCT FROM OLD.sgst_minor
       OR NEW.igst_minor IS DISTINCT FROM OLD.igst_minor OR NEW.total_minor IS DISTINCT FROM OLD.total_minor
       OR NEW.credit_note_for_id IS DISTINCT FROM OLD.credit_note_for_id THEN
      RAISE EXCEPTION 'an issued invoice cannot be changed (issue a credit note)' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END $$;
CREATE TRIGGER invoices_fixed BEFORE UPDATE ON invoices FOR EACH ROW EXECUTE FUNCTION invoices_fixed_contents();

-- ---------------------------------------------------------------------- row-level security
-- Company tables: isolation by company (and the active membership check).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['billing_accounts', 'usage_records', 'wallet_entries', 'invoices', 'billing_payments']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO eigen_app USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok())) WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()))', t);
    -- The AI advisor never reads or changes invoices and payments.
    IF t IN ('invoices', 'billing_payments') THEN
      EXECUTE format('CREATE POLICY advisor_guard ON %I AS RESTRICTIVE TO eigen_app USING (NOT app_is_advisor()) WITH CHECK (NOT app_is_advisor())', t);
    END IF;
    EXECUTE format('CREATE POLICY owner_all ON %I TO CURRENT_USER USING (true) WITH CHECK (true)', t);
    IF t <> 'wallet_entries' THEN
      EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t || '_updated_at', t);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON billing_accounts, invoices, billing_payments TO eigen_app;
GRANT SELECT, INSERT ON usage_records, wallet_entries TO eigen_app;

-- advisor_scope: messages the AI advisor sends (a verification code, a reply) pass the billing gate
-- in the hub, which reads the account, usage and wallet and takes the message cost from the wallet.
-- The advisor may read those three and add wallet debits; it changes nothing else.
CREATE POLICY advisor_scope ON billing_accounts AS RESTRICTIVE FOR UPDATE TO eigen_app
  USING (NOT app_is_advisor()) WITH CHECK (NOT app_is_advisor());
CREATE POLICY advisor_scope_insert ON billing_accounts AS RESTRICTIVE FOR INSERT TO eigen_app
  WITH CHECK (NOT app_is_advisor());
CREATE POLICY advisor_scope ON usage_records AS RESTRICTIVE FOR INSERT TO eigen_app
  WITH CHECK (NOT app_is_advisor());
CREATE POLICY advisor_scope ON wallet_entries AS RESTRICTIVE FOR INSERT TO eigen_app
  WITH CHECK (NOT app_is_advisor() OR kind = 'DEBIT');

-- The plan catalogue: everyone may read it; only platform staff add or change versions.
ALTER TABLE billing_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_plans FORCE ROW LEVEL SECURITY;
CREATE POLICY everyone_read ON billing_plans FOR SELECT TO eigen_app USING (true);
CREATE POLICY staff_insert ON billing_plans FOR INSERT TO eigen_app WITH CHECK (app_is_platform_admin());
CREATE POLICY staff_update ON billing_plans FOR UPDATE TO eigen_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());
CREATE POLICY owner_all ON billing_plans TO CURRENT_USER USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON billing_plans TO eigen_app;
CREATE TRIGGER billing_plans_updated_at BEFORE UPDATE ON billing_plans FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Our own billing settings: read by the billing code (secrets stay encrypted), changed by staff.
ALTER TABLE platform_billing_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_billing_config FORCE ROW LEVEL SECURITY;
CREATE POLICY everyone_read ON platform_billing_config FOR SELECT TO eigen_app USING (true);
CREATE POLICY staff_update ON platform_billing_config FOR UPDATE TO eigen_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin() AND updated_by_user_id = app_current_user_id());
CREATE POLICY owner_all ON platform_billing_config TO CURRENT_USER USING (true) WITH CHECK (true);
GRANT SELECT, UPDATE ON platform_billing_config TO eigen_app;
CREATE TRIGGER platform_billing_config_updated_at BEFORE UPDATE ON platform_billing_config
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
INSERT INTO platform_billing_config (id) VALUES (1);

-- Number series and raw webhooks: no direct access for the app role, only the functions below.
ALTER TABLE billing_number_series ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_number_series FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON billing_number_series TO CURRENT_USER USING (true) WITH CHECK (true);
ALTER TABLE billing_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_webhook_events FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON billing_webhook_events TO CURRENT_USER USING (true) WITH CHECK (true);
CREATE TRIGGER billing_number_series_updated_at BEFORE UPDATE ON billing_number_series
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER billing_webhook_events_updated_at BEFORE UPDATE ON billing_webhook_events
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -------------------------------------------------------------- the starting plan catalogue
-- PLACEHOLDER prices (paise, GST extra): the owner sets the real prices before launch.
INSERT INTO billing_plans (code, version, name, monthly_price_minor, yearly_price_minor, included_seats,
                           extra_seat_minor, allowances, overage_rates, features, trial_days, is_public, sort_order)
VALUES
  ('TRIAL', 1, '{"en":"Free trial","hi":"मुफ़्त ट्रायल"}', 0, 0, 3, 0,
   '{"AI_TURNS":300,"VOICE_MINUTES":30,"DOCUMENT_PAGES":100,"CAMPAIGN_SENDS":200}',
   '{"AI_TURNS":0,"VOICE_MINUTES":0,"DOCUMENT_PAGES":0,"CAMPAIGN_SENDS":0}',
   '{"voice":true,"campaigns":true,"documents":true,"brokerage":true,"serviceDesk":true}', 14, false, 0),
  ('STARTER', 1, '{"en":"Starter","hi":"स्टार्टर"}', 299900, 2999000, 3, 79900,
   '{"AI_TURNS":2000,"VOICE_MINUTES":200,"DOCUMENT_PAGES":1000,"CAMPAIGN_SENDS":5000}',
   '{"AI_TURNS":200,"VOICE_MINUTES":600,"DOCUMENT_PAGES":300,"CAMPAIGN_SENDS":50}',
   '{"voice":false,"campaigns":true,"documents":true,"brokerage":false,"serviceDesk":false}', 0, true, 1),
  ('GROWTH', 1, '{"en":"Growth","hi":"ग्रोथ"}', 999900, 9999000, 10, 69900,
   '{"AI_TURNS":10000,"VOICE_MINUTES":1500,"DOCUMENT_PAGES":5000,"CAMPAIGN_SENDS":30000}',
   '{"AI_TURNS":150,"VOICE_MINUTES":500,"DOCUMENT_PAGES":250,"CAMPAIGN_SENDS":40}',
   '{"voice":true,"campaigns":true,"documents":true,"brokerage":true,"serviceDesk":false}', 0, true, 2),
  ('ENTERPRISE', 1, '{"en":"Enterprise","hi":"एंटरप्राइज़"}', 2999900, 29999000, 30, 59900,
   '{"AI_TURNS":50000,"VOICE_MINUTES":8000,"DOCUMENT_PAGES":25000,"CAMPAIGN_SENDS":150000}',
   '{"AI_TURNS":100,"VOICE_MINUTES":400,"DOCUMENT_PAGES":200,"CAMPAIGN_SENDS":30}',
   '{"voice":true,"campaigns":true,"documents":true,"brokerage":true,"serviceDesk":true}', 0, true, 3);

-- Every company has a billing account from the start: a 14-day trial (no card).
CREATE FUNCTION billing_account_for_new_org() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  BEGIN
    INSERT INTO billing_accounts (organization_id, status, plan_id, trial_ends_at)
    SELECT NEW.id, 'TRIALING', p.id, now() + make_interval(days => p.trial_days)
      FROM billing_plans p WHERE p.code = 'TRIAL' ORDER BY p.version DESC LIMIT 1
    ON CONFLICT (organization_id) DO NOTHING;
    -- A small wallet credit for message costs during the trial (no card needed).
    INSERT INTO wallet_entries (organization_id, kind, amount_minor, reason, source_type, source_id)
    SELECT NEW.id, 'CREDIT', c.trial_credit_minor, 'TRIAL_CREDIT', 'TRIAL', NEW.id::text
      FROM platform_billing_config c WHERE c.id = 1 AND c.trial_credit_minor > 0
    ON CONFLICT DO NOTHING;
    RETURN NEW;
  END $$;
CREATE TRIGGER organizations_billing_account AFTER INSERT ON organizations
  FOR EACH ROW EXECUTE FUNCTION billing_account_for_new_org();
INSERT INTO billing_accounts (organization_id, status, plan_id, trial_ends_at)
SELECT o.id, 'TRIALING', p.id, now() + interval '14 days'
  FROM organizations o CROSS JOIN (SELECT id FROM billing_plans WHERE code = 'TRIAL' AND version = 1) p;
INSERT INTO wallet_entries (organization_id, kind, amount_minor, reason, source_type, source_id)
SELECT o.id, 'CREDIT', 50000, 'TRIAL_CREDIT', 'TRIAL', o.id::text FROM organizations o;

-- ------------------------------------------------------------------- narrow functions
-- The next number of a gap-free series ("INVOICE:2026-27"). The row stays locked until the
-- calling transaction ends: if it rolls back, the number is not used, so there are no gaps.
CREATE FUNCTION billing_next_number(p_series text) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DECLARE v integer;
  BEGIN
    IF app_current_org_id() IS NULL OR app_is_advisor() THEN
      RAISE EXCEPTION 'company context required' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF p_series !~ '^(INVOICE|CREDIT_NOTE):[0-9]{4}-[0-9]{2}$' THEN
      RAISE EXCEPTION 'invalid series %', p_series;
    END IF;
    INSERT INTO billing_number_series (key, last_number) VALUES (p_series, 1)
    ON CONFLICT (key) DO UPDATE SET last_number = billing_number_series.last_number + 1
    RETURNING last_number INTO v;
    RETURN v;
  END $$;

-- Stores a provider webhook exactly as received. A repeated event id is not stored twice.
CREATE FUNCTION billing_webhook_store(p_provider text, p_event_id text, p_event_type text,
                                      p_signature_valid boolean, p_raw_body text)
  RETURNS TABLE (id uuid, duplicate boolean)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DECLARE v_id uuid;
  BEGIN
    IF char_length(p_raw_body) > 1000000 OR char_length(p_event_id) > 200 THEN
      RAISE EXCEPTION 'webhook too large';
    END IF;
    INSERT INTO billing_webhook_events (provider, event_id, event_type, signature_valid, raw_body, status)
    VALUES (p_provider::"BillingProvider", p_event_id, left(p_event_type, 100), p_signature_valid, p_raw_body,
            CASE WHEN p_signature_valid THEN 'RECEIVED' ELSE 'IGNORED' END::"BillingWebhookStatus")
    ON CONFLICT (provider, event_id) DO NOTHING
    RETURNING billing_webhook_events.id INTO v_id;
    IF v_id IS NULL THEN
      SELECT w.id INTO v_id FROM billing_webhook_events w
       WHERE w.provider = p_provider::"BillingProvider" AND w.event_id = p_event_id;
      RETURN QUERY SELECT v_id, true;
    ELSE
      RETURN QUERY SELECT v_id, false;
    END IF;
  END $$;

-- Verified webhooks waiting to be processed (the worker claims a batch; SKIP LOCKED).
CREATE FUNCTION billing_webhook_claim(p_limit integer, p_max_attempts integer)
  RETURNS TABLE (id uuid, provider text, event_id text, event_type text, raw_body text, received_at timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  BEGIN
    RETURN QUERY
      UPDATE billing_webhook_events w SET attempts = w.attempts + 1
       WHERE w.id IN (SELECT x.id FROM billing_webhook_events x
                       WHERE x.signature_valid AND x.status IN ('RECEIVED', 'FAILED')
                         AND x.attempts < p_max_attempts
                       ORDER BY x.received_at LIMIT p_limit FOR UPDATE SKIP LOCKED)
      RETURNING w.id, w.provider::text, w.event_id, w.event_type, w.raw_body, w.received_at;
  END $$;

CREATE FUNCTION billing_webhook_finish(p_id uuid, p_status text, p_org uuid, p_error text)
  RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    UPDATE billing_webhook_events
       SET status = p_status::"BillingWebhookStatus", organization_id = COALESCE(p_org, organization_id),
           error = left(p_error, 500), processed_at = CASE WHEN p_status = 'FAILED' THEN NULL ELSE now() END
     WHERE id = p_id
  $$;

-- Which company a provider payment link or payment belongs to (an id only).
CREATE FUNCTION billing_payment_owner(p_link_id text, p_payment_id text, p_our_id uuid) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT p.organization_id FROM billing_payments p
     WHERE (p_link_id IS NOT NULL AND p.provider_link_id = p_link_id)
        OR (p_payment_id IS NOT NULL AND p.provider_payment_id = p_payment_id)
        OR (p_our_id IS NOT NULL AND p.id = p_our_id)
     LIMIT 1
  $$;

-- Companies whose billing needs the nightly look (ids only).
CREATE FUNCTION billing_accounts_due(p_limit integer)
  RETURNS TABLE (organization_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT a.organization_id FROM billing_accounts a
     WHERE a.status <> 'SUSPENDED'
     ORDER BY a.updated_at LIMIT p_limit
  $$;

-- Platform: every company with plan, status, unpaid invoices and wallet balance (staff only).
CREATE FUNCTION billing_platform_accounts(p_limit integer, p_offset integer)
  RETURNS TABLE (organization_id uuid, name text, plan_code text, plan_version integer, status text,
                 unpaid_count bigint, unpaid_minor bigint, wallet_minor bigint, total bigint)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  BEGIN
    PERFORM platform_require_admin('platform.billing.listed', NULL, '{}'::jsonb);
    RETURN QUERY
      SELECT o.id, o.name, p.code, p.version, a.status::text,
             (SELECT count(*) FROM invoices i WHERE i.organization_id = o.id AND i.kind = 'INVOICE' AND i.status = 'ISSUED'),
             (SELECT COALESCE(sum(i.total_minor - i.paid_minor - i.tds_minor), 0)::bigint FROM invoices i
               WHERE i.organization_id = o.id AND i.kind = 'INVOICE' AND i.status = 'ISSUED'),
             (SELECT COALESCE(sum(CASE WHEN w.kind = 'CREDIT' THEN w.amount_minor ELSE -w.amount_minor END), 0)::bigint
                FROM wallet_entries w WHERE w.organization_id = o.id),
             count(*) OVER ()
        FROM billing_accounts a JOIN organizations o ON o.id = a.organization_id
        JOIN billing_plans p ON p.id = a.plan_id
       ORDER BY o.name LIMIT p_limit OFFSET p_offset;
  END $$;

-- Platform: a manual wallet credit with a reason (audited, announced as wallet.credited).
CREATE FUNCTION billing_staff_credit(p_org uuid, p_amount bigint, p_reason text) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DECLARE
    v_admin uuid := app_current_user_id();
    v_entry uuid := gen_random_uuid();
    v_event uuid := gen_random_uuid();
    v_label text;
  BEGIN
    IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 10000000000 THEN
      RAISE EXCEPTION 'invalid amount';
    END IF;
    IF p_reason IS NULL OR char_length(trim(p_reason)) < 5 THEN
      RAISE EXCEPTION 'a reason is required';
    END IF;
    PERFORM platform_require_admin('platform.billing.wallet_credited', p_org,
      jsonb_build_object('amountMinor', p_amount::text, 'reason', p_reason));
    INSERT INTO wallet_entries (id, organization_id, kind, amount_minor, reason, source_type, source_id, note, created_by_user_id)
    VALUES (v_entry, p_org, 'CREDIT', p_amount, 'MANUAL_CREDIT', 'STAFF', v_entry::text, left(p_reason, 500), v_admin);
    SELECT u.name INTO v_label FROM users u WHERE u.id = v_admin;
    INSERT INTO outbox_events (id, organization_id, type, payload, idempotency_key)
    VALUES (v_event, p_org, 'wallet.credited',
            jsonb_build_object('entryId', v_entry, 'amountMinor', p_amount::text, 'reason', 'MANUAL_CREDIT'),
            v_event::text);
    INSERT INTO audit_events (organization_id, actor_type, actor_user_id, actor_label, action,
                              entity_type, entity_id, metadata, source_event_id)
    VALUES (p_org, 'PLATFORM_ADMIN', v_admin, v_label, 'wallet.credited', 'wallet_entry', v_entry::text,
            jsonb_build_object('amountMinor', p_amount::text, 'reason', p_reason), v_event);
    RETURN v_entry;
  END $$;

-- Platform: the SUSPENDED flag (a simple switch; lifting it returns the company to ACTIVE and the
-- nightly billing look decides again).
CREATE FUNCTION billing_staff_set_suspended(p_org uuid, p_suspended boolean, p_reason text) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DECLARE
    v_admin uuid := app_current_user_id();
    v_event uuid := gen_random_uuid();
    v_label text;
    v_type text := CASE WHEN p_suspended THEN 'account.restricted' ELSE 'account.restored' END;
  BEGIN
    PERFORM platform_require_admin(
      CASE WHEN p_suspended THEN 'platform.billing.suspended' ELSE 'platform.billing.unsuspended' END,
      p_org, jsonb_build_object('reason', p_reason));
    UPDATE billing_accounts
       SET status = CASE WHEN p_suspended THEN 'SUSPENDED' ELSE 'ACTIVE' END::"BillingStatus",
           status_reason = CASE WHEN p_suspended THEN left(p_reason, 200) ELSE NULL END,
           suspended_at = CASE WHEN p_suspended THEN now() ELSE NULL END,
           restricted_at = CASE WHEN p_suspended THEN restricted_at ELSE NULL END,
           past_due_since = CASE WHEN p_suspended THEN past_due_since ELSE NULL END
     WHERE organization_id = p_org AND (status = 'SUSPENDED') <> p_suspended;
    IF NOT FOUND THEN RETURN false; END IF;
    SELECT u.name INTO v_label FROM users u WHERE u.id = v_admin;
    INSERT INTO outbox_events (id, organization_id, type, payload, idempotency_key)
    VALUES (v_event, p_org, v_type,
            jsonb_build_object('status', CASE WHEN p_suspended THEN 'SUSPENDED' ELSE 'ACTIVE' END,
                               'reason', CASE WHEN p_suspended THEN 'SUSPENDED_BY_STAFF' ELSE 'LIFTED_BY_STAFF' END),
            v_event::text);
    INSERT INTO audit_events (organization_id, actor_type, actor_user_id, actor_label, action,
                              entity_type, entity_id, metadata, source_event_id)
    VALUES (p_org, 'PLATFORM_ADMIN', v_admin, v_label, v_type, 'billing_account', p_org::text,
            jsonb_build_object('reason', p_reason), v_event);
    RETURN true;
  END $$;

REVOKE ALL ON FUNCTION billing_next_number(text), billing_webhook_store(text, text, text, boolean, text),
  billing_webhook_claim(integer, integer), billing_webhook_finish(uuid, text, uuid, text),
  billing_payment_owner(text, text, uuid), billing_accounts_due(integer),
  billing_platform_accounts(integer, integer), billing_staff_credit(uuid, bigint, text),
  billing_staff_set_suspended(uuid, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing_next_number(text), billing_webhook_store(text, text, text, boolean, text),
  billing_webhook_claim(integer, integer), billing_webhook_finish(uuid, text, uuid, text),
  billing_payment_owner(text, text, uuid), billing_accounts_due(integer),
  billing_platform_accounts(integer, integer), billing_staff_credit(uuid, bigint, text),
  billing_staff_set_suspended(uuid, boolean, text) TO eigen_app;

-- Platform: a payment received outside the payment link (bank transfer), with the TDS the
-- customer deducted. Settles the invoice when paid + TDS + credits cover it.
CREATE FUNCTION billing_staff_record_payment(p_org uuid, p_invoice uuid, p_amount bigint, p_tds bigint,
                                             p_reference text) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DECLARE
    v_admin uuid := app_current_user_id();
    v_payment uuid := gen_random_uuid();
    v_event uuid := gen_random_uuid();
    v_inv invoices%ROWTYPE;
    v_label text;
  BEGIN
    IF p_amount IS NULL OR p_amount < 0 OR p_tds IS NULL OR p_tds < 0 OR p_amount + p_tds <= 0 THEN
      RAISE EXCEPTION 'invalid amounts';
    END IF;
    PERFORM platform_require_admin('platform.billing.payment_recorded', p_org,
      jsonb_build_object('invoiceId', p_invoice, 'amountMinor', p_amount::text, 'tdsMinor', p_tds::text,
                         'reference', left(p_reference, 100)));
    SELECT * INTO v_inv FROM invoices WHERE id = p_invoice AND organization_id = p_org FOR UPDATE;
    IF NOT FOUND OR v_inv.kind <> 'INVOICE' OR v_inv.status <> 'ISSUED' THEN
      RAISE EXCEPTION 'no open invoice';
    END IF;
    IF p_amount + p_tds > v_inv.total_minor - v_inv.paid_minor - v_inv.tds_minor - v_inv.credited_minor THEN
      RAISE EXCEPTION 'more than the amount due';
    END IF;
    IF p_amount > 0 THEN
      INSERT INTO billing_payments (id, organization_id, invoice_id, purpose, provider, status, amount_minor,
                                    tds_minor, idempotency_key, manual, paid_at, created_by_user_id, failure_reason)
      VALUES (v_payment, p_org, p_invoice, 'INVOICE', 'FAKE', 'PAID', p_amount, p_tds,
              'manual:' || v_payment::text, true, now(), v_admin, left(p_reference, 100));
    END IF;
    UPDATE invoices
       SET paid_minor = paid_minor + p_amount, tds_minor = tds_minor + p_tds,
           status = CASE WHEN paid_minor + p_amount + tds_minor + p_tds + credited_minor >= total_minor
                         THEN 'PAID' ELSE status END::"InvoiceStatus",
           paid_at = CASE WHEN paid_minor + p_amount + tds_minor + p_tds + credited_minor >= total_minor
                          THEN now() ELSE paid_at END
     WHERE id = p_invoice;
    SELECT u.name INTO v_label FROM users u WHERE u.id = v_admin;
    INSERT INTO outbox_events (id, organization_id, type, payload, idempotency_key)
    VALUES (v_event, p_org, 'payment.succeeded',
            jsonb_build_object('paymentId', v_payment, 'invoiceId', p_invoice, 'purpose', 'INVOICE',
                               'amountMinor', (p_amount + p_tds)::text),
            v_event::text);
    INSERT INTO audit_events (organization_id, actor_type, actor_user_id, actor_label, action,
                              entity_type, entity_id, metadata, source_event_id)
    VALUES (p_org, 'PLATFORM_ADMIN', v_admin, v_label, 'payment.succeeded', 'invoice', p_invoice::text,
            jsonb_build_object('amountMinor', p_amount::text, 'tdsMinor', p_tds::text, 'manual', true), v_event);
    RETURN v_payment;
  END $$;
REVOKE ALL ON FUNCTION billing_staff_record_payment(uuid, uuid, bigint, bigint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing_staff_record_payment(uuid, uuid, bigint, bigint, text) TO eigen_app;

-- Worker: billing work still to do across companies (ids only): payment requests without a
-- provider link (last 2 days) and invoices without their stored PDF or first email.
CREATE FUNCTION billing_pending_work(p_limit integer)
  RETURNS TABLE (kind text, organization_id uuid, id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    (SELECT 'LINK'::text, p.organization_id, p.id FROM billing_payments p
      WHERE p.status = 'CREATED' AND p.provider_link_id IS NULL AND NOT p.manual
        AND p.created_at > now() - interval '2 days'
      ORDER BY p.created_at LIMIT p_limit)
    UNION ALL
    (SELECT 'PDF'::text, i.organization_id, i.id FROM invoices i
      WHERE i.pdf_key IS NULL OR (i.kind = 'INVOICE' AND i.pdf_sent_at IS NULL)
      ORDER BY i.created_at LIMIT p_limit)
  $$;
REVOKE ALL ON FUNCTION billing_pending_work(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing_pending_work(integer) TO eigen_app;

-- Staff billing actions written by the app itself (plan versions, settings, credit notes):
-- checks the caller is platform staff and records the action, for billing actions only.
CREATE FUNCTION billing_staff_audit(p_action text, p_org uuid, p_metadata jsonb) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  BEGIN
    IF p_action !~ '^platform\.billing\.[a-z_]+$' THEN
      RAISE EXCEPTION 'not a billing action' USING ERRCODE = 'insufficient_privilege';
    END IF;
    PERFORM platform_require_admin(p_action, p_org, p_metadata);
  END $$;
REVOKE ALL ON FUNCTION billing_staff_audit(text, uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing_staff_audit(text, uuid, jsonb) TO eigen_app;
