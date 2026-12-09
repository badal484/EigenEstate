-- Pay before access (ADR 0075): no free trial unless platform staff switch it on. A new company
-- starts AWAITING_PAYMENT: nothing works except choosing a plan and paying. The plan starts, and
-- its tax invoice is issued, only when the provider's verified webhook says the first payment
-- was made (payment purpose PLAN_START).
-- (The new enum values come from the previous migration: they must be committed first.)

ALTER TABLE "billing_payments"
  ADD COLUMN "plan_id" UUID REFERENCES "billing_plans"("id"),
  ADD COLUMN "plan_interval" "BillingInterval",
  ADD COLUMN "plan_seats" INTEGER CHECK ("plan_seats" IS NULL OR "plan_seats" >= 0);

ALTER TABLE "platform_billing_config"
  ADD COLUMN "new_company_trial" BOOLEAN NOT NULL DEFAULT false;

-- Every company still gets a billing account from the start; with the trial off it waits for the
-- first payment and gets no trial credit.
CREATE OR REPLACE FUNCTION billing_account_for_new_org() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DECLARE
    v_trial boolean;
  BEGIN
    SELECT c.new_company_trial INTO v_trial FROM platform_billing_config c WHERE c.id = 1;
    IF coalesce(v_trial, false) THEN
      INSERT INTO billing_accounts (organization_id, status, plan_id, trial_ends_at)
      SELECT NEW.id, 'TRIALING', p.id, now() + make_interval(days => p.trial_days)
        FROM billing_plans p WHERE p.code = 'TRIAL' ORDER BY p.version DESC LIMIT 1
      ON CONFLICT (organization_id) DO NOTHING;
      INSERT INTO wallet_entries (organization_id, kind, amount_minor, reason, source_type, source_id)
      SELECT NEW.id, 'CREDIT', c.trial_credit_minor, 'TRIAL_CREDIT', 'TRIAL', NEW.id::text
        FROM platform_billing_config c WHERE c.id = 1 AND c.trial_credit_minor > 0
      ON CONFLICT DO NOTHING;
    ELSE
      -- The TRIAL plan row only fills the required plan; the status blocks everything.
      INSERT INTO billing_accounts (organization_id, status, plan_id, trial_ends_at)
      SELECT NEW.id, 'AWAITING_PAYMENT', p.id, NULL
        FROM billing_plans p WHERE p.code = 'TRIAL' ORDER BY p.version DESC LIMIT 1
      ON CONFLICT (organization_id) DO NOTHING;
    END IF;
    RETURN NEW;
  END $$;

-- Yes/no for the session: is the person's active company still waiting for its first payment?
-- Answers only for a company the signed-in person is an active member of.
CREATE FUNCTION billing_awaiting_payment(p_org uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT EXISTS (
      SELECT 1 FROM billing_accounts a
        JOIN memberships m ON m.organization_id = a.organization_id
       WHERE a.organization_id = p_org
         AND a.status = 'AWAITING_PAYMENT'
         AND m.user_id = app_current_user_id()
         AND m.status = 'ACTIVE'
    )
  $$;
REVOKE ALL ON FUNCTION billing_awaiting_payment(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing_awaiting_payment(uuid) TO eigen_app;
