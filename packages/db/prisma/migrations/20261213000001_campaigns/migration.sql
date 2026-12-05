-- Campaigns, audiences, follow-up journeys, outbound safety switches and booking payments (Prompt 7).

-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'SCHEDULED', 'RUNNING', 'PAUSED', 'STOPPED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "CampaignEnrollmentStatus" AS ENUM ('PENDING', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'SKIPPED', 'FAILED', 'OPTED_OUT');

-- CreateEnum
CREATE TYPE "AudienceKind" AS ENUM ('FILTER', 'LIST');

-- CreateEnum
CREATE TYPE "JourneyStatus" AS ENUM ('OFF', 'ON');

-- CreateEnum
CREATE TYPE "JourneyEnrollmentStatus" AS ENUM ('ACTIVE', 'COMPLETED', 'EXITED', 'FAILED');


-- CreateTable
CREATE TABLE "outbound_settings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "call_start_minute" INTEGER NOT NULL DEFAULT 600,
    "call_end_minute" INTEGER NOT NULL DEFAULT 1140,
    "call_days" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5, 6]::INTEGER[],
    "max_concurrent_calls" INTEGER NOT NULL DEFAULT 3,
    "max_concurrent_per_number" INTEGER NOT NULL DEFAULT 1,
    "calls_per_minute_per_number" INTEGER NOT NULL DEFAULT 2,
    "daily_cap_per_number" INTEGER NOT NULL DEFAULT 150,
    "retry_gap_minutes" INTEGER NOT NULL DEFAULT 240,
    "max_call_attempts" INTEGER NOT NULL DEFAULT 3,
    "max_journeys_per_contact" INTEGER NOT NULL DEFAULT 2,
    "recent_contact_days" INTEGER NOT NULL DEFAULT 7,
    "excluded_deal_stage_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "pause_opt_out_bp" INTEGER NOT NULL DEFAULT 300,
    "pause_failure_bp" INTEGER NOT NULL DEFAULT 2500,
    "pause_min_sends" INTEGER NOT NULL DEFAULT 50,
    "attribution_reply_days" INTEGER NOT NULL DEFAULT 14,
    "attribution_booking_days" INTEGER NOT NULL DEFAULT 60,
    "stop_all" BOOLEAN NOT NULL DEFAULT false,
    "stop_all_changed_at" TIMESTAMPTZ(3),
    "stop_all_changed_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbound_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "company_holidays" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "company_holidays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_controls" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "emergency_stop" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT,
    "changed_at" TIMESTAMPTZ(3),
    "changed_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_controls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audiences" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "AudienceKind" NOT NULL,
    "filter" JSONB NOT NULL DEFAULT '{}',
    "exclude_audience_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "created_by_user_id" UUID NOT NULL,
    "import_job_id" UUID,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audiences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audience_members" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "audience_id" UUID NOT NULL,
    "contact_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audience_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaigns" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "purpose" "ContactPurpose" NOT NULL,
    "service_reason" TEXT,
    "channels" "MessageChannel"[],
    "variants" JSONB NOT NULL DEFAULT '[]',
    "template_values" JSONB NOT NULL DEFAULT '{}',
    "voice_goal" TEXT,
    "voice_context" TEXT,
    "audience_id" UUID NOT NULL,
    "start_at" TIMESTAMPTZ(3) NOT NULL,
    "end_at" TIMESTAMPTZ(3),
    "allowed_days" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5, 6]::INTEGER[],
    "per_minute" INTEGER NOT NULL DEFAULT 20,
    "budget_minor" BIGINT,
    "spent_minor" BIGINT NOT NULL DEFAULT 0,
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "status" "CampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "paused_reason" TEXT,
    "created_by_user_id" UUID NOT NULL,
    "submitted_at" TIMESTAMPTZ(3),
    "approved_by_user_id" UUID,
    "approved_at" TIMESTAMPTZ(3),
    "approval_snapshot" JSONB,
    "launched_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),
    "launch_stats" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_enrollments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "contact_id" UUID NOT NULL,
    "status" "CampaignEnrollmentStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "variant" TEXT,
    "channel" "MessageChannel",
    "locale" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3),
    "started_at" TIMESTAMPTZ(3),
    "message_id" UUID,
    "call_id" UUID,
    "cost_minor" BIGINT NOT NULL DEFAULT 0,
    "finished_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_enrollment_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "contact_id" UUID NOT NULL,
    "from_status" "CampaignEnrollmentStatus",
    "to_status" "CampaignEnrollmentStatus" NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_enrollment_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journeys" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "trigger_config" JSONB NOT NULL DEFAULT '{}',
    "purpose" "ContactPurpose" NOT NULL DEFAULT 'SERVICE',
    "status" "JourneyStatus" NOT NULL DEFAULT 'OFF',
    "priority" INTEGER NOT NULL DEFAULT 50,
    "current_version_id" UUID,
    "starter_key" TEXT,
    "paused_reason" TEXT,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journeys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journey_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "journey_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "steps" JSONB NOT NULL,
    "exit_rules" TEXT[],
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journey_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journey_enrollments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "journey_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "contact_id" UUID NOT NULL,
    "status" "JourneyEnrollmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "exit_reason" TEXT,
    "step_id" TEXT,
    "waiting_for" TEXT,
    "next_run_at" TIMESTAMPTZ(3),
    "locked_at" TIMESTAMPTZ(3),
    "context" JSONB NOT NULL DEFAULT '{}',
    "trigger_key" TEXT NOT NULL,
    "call_id" UUID,
    "entered_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journey_enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journey_step_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "journey_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "contact_id" UUID NOT NULL,
    "step_id" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "detail" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journey_step_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbound_touches" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "contact_id" UUID NOT NULL,
    "campaign_id" UUID,
    "journey_id" UUID,
    "channel" "MessageChannel" NOT NULL,
    "message_id" UUID,
    "call_id" UUID,
    "variant" TEXT,
    "locale" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbound_touches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_payments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "schedule_index" INTEGER,
    "amount_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "paid_on" DATE NOT NULL,
    "reference" TEXT,
    "recorded_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "outbound_settings_organization_id_key" ON "outbound_settings"("organization_id");

-- CreateIndex
CREATE INDEX "outbound_settings_organization_id_idx" ON "outbound_settings"("organization_id");

-- CreateIndex
CREATE INDEX "company_holidays_organization_id_idx" ON "company_holidays"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "company_holidays_organization_id_date_key" ON "company_holidays"("organization_id", "date");

-- CreateIndex
CREATE INDEX "audiences_organization_id_idx" ON "audiences"("organization_id");

-- CreateIndex
CREATE INDEX "audience_members_organization_id_idx" ON "audience_members"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "audience_members_audience_id_contact_id_key" ON "audience_members"("audience_id", "contact_id");

-- CreateIndex
CREATE INDEX "campaigns_organization_id_idx" ON "campaigns"("organization_id");

-- CreateIndex
CREATE INDEX "campaigns_status_idx" ON "campaigns"("status");

-- CreateIndex
CREATE INDEX "campaign_enrollments_organization_id_idx" ON "campaign_enrollments"("organization_id");

-- CreateIndex
CREATE INDEX "campaign_enrollments_campaign_id_status_next_attempt_at_idx" ON "campaign_enrollments"("campaign_id", "status", "next_attempt_at");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_enrollments_campaign_id_contact_id_key" ON "campaign_enrollments"("campaign_id", "contact_id");

-- CreateIndex
CREATE INDEX "campaign_enrollment_events_organization_id_idx" ON "campaign_enrollment_events"("organization_id");

-- CreateIndex
CREATE INDEX "campaign_enrollment_events_enrollment_id_idx" ON "campaign_enrollment_events"("enrollment_id");

-- CreateIndex
CREATE INDEX "journeys_organization_id_idx" ON "journeys"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "journeys_organization_id_starter_key_key" ON "journeys"("organization_id", "starter_key");

-- CreateIndex
CREATE INDEX "journey_versions_organization_id_idx" ON "journey_versions"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "journey_versions_journey_id_version_key" ON "journey_versions"("journey_id", "version");

-- CreateIndex
CREATE INDEX "journey_enrollments_organization_id_idx" ON "journey_enrollments"("organization_id");

-- CreateIndex
CREATE INDEX "journey_enrollments_status_next_run_at_idx" ON "journey_enrollments"("status", "next_run_at");

-- CreateIndex
CREATE INDEX "journey_enrollments_contact_id_status_idx" ON "journey_enrollments"("contact_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "journey_enrollments_journey_id_trigger_key_key" ON "journey_enrollments"("journey_id", "trigger_key");

-- CreateIndex
CREATE INDEX "journey_step_runs_organization_id_idx" ON "journey_step_runs"("organization_id");

-- CreateIndex
CREATE INDEX "journey_step_runs_journey_id_step_id_idx" ON "journey_step_runs"("journey_id", "step_id");

-- CreateIndex
CREATE INDEX "outbound_touches_organization_id_idx" ON "outbound_touches"("organization_id");

-- CreateIndex
CREATE INDEX "outbound_touches_contact_id_created_at_idx" ON "outbound_touches"("contact_id", "created_at");

-- CreateIndex
CREATE INDEX "outbound_touches_campaign_id_idx" ON "outbound_touches"("campaign_id");

-- CreateIndex
CREATE INDEX "booking_payments_organization_id_idx" ON "booking_payments"("organization_id");

-- CreateIndex
CREATE INDEX "booking_payments_booking_id_idx" ON "booking_payments"("booking_id");

-- AddForeignKey
ALTER TABLE "audience_members" ADD CONSTRAINT "audience_members_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written: rules, company isolation, record visibility, narrow lookups.
-- ---------------------------------------------------------------------------

-- The company's calling window can only be narrower than the legal 09:00-21:00 (India time).
ALTER TABLE outbound_settings ADD CONSTRAINT outbound_settings_window_check
  CHECK (call_start_minute >= 540 AND call_end_minute <= 1260 AND call_start_minute < call_end_minute);
ALTER TABLE outbound_settings ADD CONSTRAINT outbound_settings_limits_check
  CHECK (max_concurrent_calls BETWEEN 1 AND 50 AND max_concurrent_per_number BETWEEN 1 AND 10
     AND calls_per_minute_per_number BETWEEN 1 AND 30 AND daily_cap_per_number BETWEEN 1 AND 2000
     AND retry_gap_minutes BETWEEN 30 AND 10080 AND max_call_attempts BETWEEN 1 AND 5
     AND max_journeys_per_contact BETWEEN 1 AND 10 AND recent_contact_days BETWEEN 0 AND 90
     AND pause_opt_out_bp BETWEEN 1 AND 10000 AND pause_failure_bp BETWEEN 1 AND 10000
     AND pause_min_sends BETWEEN 1 AND 100000
     AND attribution_reply_days BETWEEN 1 AND 90 AND attribution_booking_days BETWEEN 1 AND 365
     AND call_days <@ ARRAY[0,1,2,3,4,5,6]);
ALTER TABLE campaigns ADD CONSTRAINT campaigns_speed_check CHECK (per_minute BETWEEN 1 AND 600);
ALTER TABLE campaigns ADD CONSTRAINT campaigns_money_check
  CHECK (spent_minor >= 0 AND (budget_minor IS NULL OR budget_minor > 0) AND currency = 'INR');
ALTER TABLE campaigns ADD CONSTRAINT campaigns_context_check
  CHECK (voice_context IS NULL OR char_length(voice_context) <= 500);
ALTER TABLE campaigns ADD CONSTRAINT campaigns_service_reason_check
  CHECK (purpose <> 'SERVICE' OR (service_reason IS NOT NULL AND char_length(service_reason) >= 10));
ALTER TABLE platform_controls ADD CONSTRAINT platform_controls_one_row CHECK (id = 1);
INSERT INTO platform_controls (id) VALUES (1);

-- Foreign keys.
ALTER TABLE outbound_settings ADD FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE company_holidays ADD FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE audiences ADD FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE audience_members ADD FOREIGN KEY (audience_id) REFERENCES audiences(id) ON DELETE CASCADE;
ALTER TABLE campaigns ADD FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE campaigns ADD FOREIGN KEY (audience_id) REFERENCES audiences(id);
ALTER TABLE campaign_enrollments ADD FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE;
ALTER TABLE campaign_enrollments ADD FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE;
ALTER TABLE campaign_enrollment_events ADD FOREIGN KEY (enrollment_id) REFERENCES campaign_enrollments(id) ON DELETE CASCADE;
ALTER TABLE journeys ADD FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE journey_versions ADD FOREIGN KEY (journey_id) REFERENCES journeys(id) ON DELETE CASCADE;
ALTER TABLE journey_enrollments ADD FOREIGN KEY (journey_id) REFERENCES journeys(id) ON DELETE CASCADE;
ALTER TABLE journey_enrollments ADD FOREIGN KEY (version_id) REFERENCES journey_versions(id);
ALTER TABLE journey_enrollments ADD FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE;
ALTER TABLE journey_step_runs ADD FOREIGN KEY (enrollment_id) REFERENCES journey_enrollments(id) ON DELETE CASCADE;
ALTER TABLE outbound_touches ADD FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE;

-- Company tables (no people in them): isolation by company.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['outbound_settings', 'company_holidays', 'audiences', 'campaigns',
                           'journeys', 'journey_versions']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO eigen_app USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok())) WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()))', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t || '_updated_at', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON outbound_settings, audiences, campaigns, journeys, journey_versions TO eigen_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON company_holidays TO eigen_app;

-- Tables about people follow the contact's record visibility (the contact must be visible).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['audience_members', 'campaign_enrollments', 'campaign_enrollment_events',
                           'journey_enrollments', 'journey_step_runs', 'outbound_touches']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO eigen_app USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()) AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = %I.contact_id)) WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()) AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = %I.contact_id))', t, t, t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t || '_updated_at', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON campaign_enrollments, journey_enrollments, outbound_touches TO eigen_app;
GRANT SELECT, INSERT ON campaign_enrollment_events, journey_step_runs TO eigen_app;
GRANT SELECT, INSERT, DELETE ON audience_members TO eigen_app;

-- The AI advisor never reads or changes campaign data.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['outbound_settings', 'company_holidays', 'audiences', 'audience_members',
                           'campaigns', 'campaign_enrollments', 'campaign_enrollment_events',
                           'journeys', 'journey_versions', 'journey_enrollments', 'journey_step_runs',
                           'outbound_touches']
  LOOP
    EXECUTE format('CREATE POLICY advisor_guard ON %I AS RESTRICTIVE TO eigen_app USING (NOT app_is_advisor()) WITH CHECK (NOT app_is_advisor())', t);
  END LOOP;
END $$;

-- Platform controls: everyone reads through outbound_emergency_stop(); only staff change it.
ALTER TABLE platform_controls ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_controls FORCE ROW LEVEL SECURITY;
CREATE POLICY staff_read ON platform_controls FOR SELECT TO eigen_app USING (app_is_platform_admin());
CREATE POLICY staff_update ON platform_controls FOR UPDATE TO eigen_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin() AND changed_by_user_id = app_current_user_id());
CREATE POLICY owner_all ON platform_controls TO CURRENT_USER USING (true) WITH CHECK (true);
GRANT SELECT, UPDATE ON platform_controls TO eigen_app;
CREATE TRIGGER platform_controls_updated_at BEFORE UPDATE ON platform_controls
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Owner read for the narrow functions below.
CREATE POLICY owner_read ON campaigns FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY owner_read ON campaign_enrollments FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY owner_read ON journeys FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY owner_read ON journey_enrollments FOR SELECT TO CURRENT_USER USING (true);

-- Is the platform emergency stop on? (Fails closed: no row means stopped.)
CREATE FUNCTION outbound_emergency_stop() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$ SELECT COALESCE((SELECT emergency_stop FROM platform_controls WHERE id = 1), true) $$;

-- Campaigns with work to do (ids only).
CREATE FUNCTION campaigns_active(p_limit integer)
  RETURNS TABLE (organization_id uuid, campaign_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT c.organization_id, c.id FROM campaigns c
     WHERE c.status IN ('SCHEDULED', 'RUNNING') ORDER BY c.updated_at LIMIT p_limit
  $$;

-- Journey enrollments due now (ids only).
CREATE FUNCTION journey_enrollments_due(p_limit integer)
  RETURNS TABLE (organization_id uuid, enrollment_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT e.organization_id, e.id FROM journey_enrollments e
      LEFT JOIN messaging_settings s ON s.organization_id = e.organization_id
     WHERE e.status = 'ACTIVE'
       AND e.next_run_at <= now() + make_interval(mins => coalesce(s.dev_clock_offset_minutes, 0))
       AND (e.locked_at IS NULL OR e.locked_at < now() - interval '10 minutes')
     ORDER BY e.next_run_at LIMIT p_limit
  $$;

-- Companies with journeys turned on (for time-based triggers).
CREATE FUNCTION journeys_on(p_limit integer)
  RETURNS TABLE (organization_id uuid, journey_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT j.organization_id, j.id FROM journeys j WHERE j.status = 'ON' ORDER BY j.id LIMIT p_limit
  $$;

-- Campaign calls IN_PROGRESS for over 15 minutes with no live call (ids only).
CREATE FUNCTION campaign_stuck_enrollments(p_minutes integer, p_limit integer)
  RETURNS TABLE (organization_id uuid, enrollment_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT e.organization_id, e.id FROM campaign_enrollments e
      LEFT JOIN calls k ON k.id = e.call_id
      LEFT JOIN messaging_settings s ON s.organization_id = e.organization_id
     WHERE e.status = 'IN_PROGRESS'
       AND e.started_at < now() + make_interval(mins => coalesce(s.dev_clock_offset_minutes, 0))
                          - make_interval(mins => p_minutes)
       AND (k.id IS NULL OR k.ended_at IS NOT NULL OR k.status NOT IN ('RINGING', 'IN_PROGRESS'))
     ORDER BY e.started_at LIMIT p_limit
  $$;

REVOKE ALL ON FUNCTION outbound_emergency_stop(), campaigns_active(integer),
  journey_enrollments_due(integer), journeys_on(integer), campaign_stuck_enrollments(integer, integer)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION outbound_emergency_stop(), campaigns_active(integer),
  journey_enrollments_due(integer), journeys_on(integer), campaign_stuck_enrollments(integer, integer)
  TO eigen_app;

-- Payments received against a booking: visible with the booking (deal record visibility).
ALTER TABLE booking_payments ADD CONSTRAINT booking_payments_amount_check
  CHECK (amount_minor > 0 AND currency = 'INR' AND (schedule_index IS NULL OR schedule_index >= 0));
ALTER TABLE booking_payments ADD FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE;
ALTER TABLE booking_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_payments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON booking_payments TO eigen_app
  USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()) AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = booking_payments.booking_id))
  WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()) AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = booking_payments.booking_id));
CREATE POLICY advisor_guard ON booking_payments AS RESTRICTIVE TO eigen_app
  USING (NOT app_is_advisor()) WITH CHECK (NOT app_is_advisor());
GRANT SELECT, INSERT ON booking_payments TO eigen_app;
CREATE TRIGGER booking_payments_updated_at BEFORE UPDATE ON booking_payments
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Campaign and journey sends (priority BULK) wait behind every other due message, so a large
-- campaign never delays a reply or a payment reminder.
CREATE OR REPLACE FUNCTION notify_due_messages(p_limit integer)
  RETURNS TABLE (organization_id uuid, message_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT m.organization_id, m.id FROM messages m
      LEFT JOIN messaging_settings s ON s.organization_id = m.organization_id
     WHERE m.organization_id IS NOT NULL AND m.direction = 'OUTBOUND'
       AND (m.status IN ('SCHEDULED', 'QUEUED')
            OR (m.status = 'SENDING' AND m.updated_at < now() - interval '10 minutes'))
       AND coalesce(m.next_attempt_at, m.scheduled_for, m.created_at)
           <= now() + make_interval(mins => coalesce(s.dev_clock_offset_minutes, 0))
     ORDER BY (m.priority::text = 'BULK'), coalesce(m.next_attempt_at, m.scheduled_for, m.created_at)
     LIMIT p_limit
  $$;
