-- CreateEnum
CREATE TYPE "PhoneNumberPurpose" AS ENUM ('INBOUND_ADVISOR', 'OUTBOUND_SERVICE', 'OUTBOUND_PROMOTIONAL');

-- CreateEnum
CREATE TYPE "NumberSeries" AS ENUM ('SERIES_140', 'SERIES_1600', 'MOBILE', 'LANDLINE', 'TOLL_FREE');

-- CreateEnum
CREATE TYPE "PhoneNumberProvider" AS ENUM ('PLIVO_PLATFORM', 'PLIVO_COMPANY', 'FAKE');

-- CreateEnum
CREATE TYPE "PhoneNumberStatus" AS ENUM ('ACTIVE', 'PENDING', 'DISABLED');

-- CreateEnum
CREATE TYPE "CallDirection" AS ENUM ('INBOUND', 'OUTBOUND', 'BROWSER');

-- CreateEnum
CREATE TYPE "CallMode" AS ENUM ('PHONE', 'BROWSER_AUDIO', 'BROWSER_TEXT');

-- CreateEnum
CREATE TYPE "CallStatus" AS ENUM ('RINGING', 'IN_PROGRESS', 'COMPLETED', 'NO_ANSWER', 'BUSY', 'FAILED', 'TRANSFERRED');

-- CreateEnum
CREATE TYPE "CallOutcome" AS ENUM ('QUALIFIED', 'VISIT_BOOKED', 'CALLBACK_REQUESTED', 'NOT_INTERESTED', 'WRONG_NUMBER', 'TRANSFERRED', 'OTHER');

-- CreateEnum
CREATE TYPE "RecordingState" AS ENUM ('OFF', 'RECORDING', 'STORED', 'OBJECTED', 'DELETED');

-- CreateEnum
CREATE TYPE "CallSpeaker" AS ENUM ('CALLER', 'AGENT', 'HUMAN', 'SYSTEM');

-- CreateEnum
CREATE TYPE "CallWebhookSource" AS ENUM ('PLIVO', 'LIVEKIT');

-- CreateTable
CREATE TABLE "phone_numbers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "e164" TEXT NOT NULL,
    "label" TEXT,
    "purpose" "PhoneNumberPurpose" NOT NULL,
    "series" "NumberSeries" NOT NULL,
    "provider" "PhoneNumberProvider" NOT NULL,
    "connection_id" UUID,
    "status" "PhoneNumberStatus" NOT NULL DEFAULT 'ACTIVE',
    "greeting" JSONB NOT NULL DEFAULT '{}',
    "working_hours" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "phone_numbers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "voice_settings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "voices" JSONB NOT NULL DEFAULT '{}',
    "opening_line" JSONB NOT NULL DEFAULT '{}',
    "recording_enabled" BOOLEAN NOT NULL DEFAULT true,
    "recording_retention_days" INTEGER NOT NULL DEFAULT 90,
    "max_call_minutes" INTEGER NOT NULL DEFAULT 15,
    "silence_prompt_seconds" INTEGER NOT NULL DEFAULT 6,
    "silence_max_prompts" INTEGER NOT NULL DEFAULT 2,
    "pronunciations" JSONB NOT NULL DEFAULT '[]',
    "transfer_list" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "voice_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "calls" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "direction" "CallDirection" NOT NULL,
    "mode" "CallMode" NOT NULL DEFAULT 'PHONE',
    "purpose" "ContactPurpose",
    "status" "CallStatus" NOT NULL DEFAULT 'RINGING',
    "from_number" TEXT,
    "to_number" TEXT,
    "phone_number_id" UUID,
    "contact_id" UUID,
    "enquiry_id" UUID,
    "advisor_session_id" UUID,
    "requested_by_user_id" UUID,
    "test_mode" BOOLEAN NOT NULL DEFAULT false,
    "room_name" TEXT NOT NULL,
    "provider_call_id" TEXT,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "answered_at" TIMESTAMPTZ(3),
    "ended_at" TIMESTAMPTZ(3),
    "duration_seconds" INTEGER,
    "languages" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "recording_state" "RecordingState" NOT NULL DEFAULT 'OFF',
    "recording_key" TEXT,
    "recording_delete_at" TIMESTAMPTZ(3),
    "outcome" "CallOutcome",
    "summary" TEXT,
    "next_step" TEXT,
    "handover" JSONB,
    "failure_reason" TEXT,
    "telephony_minor" BIGINT NOT NULL DEFAULT 0,
    "stt_minor" BIGINT NOT NULL DEFAULT 0,
    "tts_minor" BIGINT NOT NULL DEFAULT 0,
    "model_minor" BIGINT NOT NULL DEFAULT 0,
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "sealed_vault" TEXT,
    "after_call_done_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "calls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "call_turns" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "call_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "speaker" "CallSpeaker" NOT NULL,
    "text" TEXT NOT NULL,
    "locale" TEXT,
    "at_ms" INTEGER NOT NULL,
    "stt_final_ms" INTEGER,
    "llm_first_token_ms" INTEGER,
    "grounding_ms" INTEGER,
    "tts_first_audio_ms" INTEGER,
    "total_ms" INTEGER,
    "grounding" TEXT,
    "grounding_misses" JSONB NOT NULL DEFAULT '[]',
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "call_turns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "call_tool_uses" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "call_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "output" JSONB,
    "error_code" TEXT,
    "duration_ms" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "call_tool_uses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "call_webhook_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "source" "CallWebhookSource" NOT NULL,
    "call_id" UUID,
    "body_hash" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "WebhookEventStatus" NOT NULL DEFAULT 'RECEIVED',
    "error" TEXT,
    "processed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "call_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "phone_numbers_e164_key" ON "phone_numbers"("e164");

-- CreateIndex
CREATE INDEX "phone_numbers_organization_id_idx" ON "phone_numbers"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "voice_settings_organization_id_key" ON "voice_settings"("organization_id");

-- CreateIndex
CREATE INDEX "voice_settings_organization_id_idx" ON "voice_settings"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "calls_advisor_session_id_key" ON "calls"("advisor_session_id");

-- CreateIndex
CREATE UNIQUE INDEX "calls_room_name_key" ON "calls"("room_name");

-- CreateIndex
CREATE UNIQUE INDEX "calls_provider_call_id_key" ON "calls"("provider_call_id");

-- CreateIndex
CREATE INDEX "calls_organization_id_idx" ON "calls"("organization_id");

-- CreateIndex
CREATE INDEX "calls_organization_id_started_at_idx" ON "calls"("organization_id", "started_at");

-- CreateIndex
CREATE INDEX "calls_contact_id_idx" ON "calls"("contact_id");

-- CreateIndex
CREATE INDEX "calls_status_updated_at_idx" ON "calls"("status", "updated_at");

-- CreateIndex
CREATE INDEX "call_turns_organization_id_idx" ON "call_turns"("organization_id");

-- CreateIndex
CREATE INDEX "call_turns_organization_id_created_at_idx" ON "call_turns"("organization_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "call_turns_call_id_seq_key" ON "call_turns"("call_id", "seq");

-- CreateIndex
CREATE INDEX "call_tool_uses_organization_id_idx" ON "call_tool_uses"("organization_id");

-- CreateIndex
CREATE INDEX "call_tool_uses_call_id_idx" ON "call_tool_uses"("call_id");

-- CreateIndex
CREATE INDEX "call_webhook_events_organization_id_idx" ON "call_webhook_events"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "call_webhook_events_source_body_hash_key" ON "call_webhook_events"("source", "body_hash");

-- AddForeignKey
ALTER TABLE "call_turns" ADD CONSTRAINT "call_turns_call_id_fkey" FOREIGN KEY ("call_id") REFERENCES "calls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_tool_uses" ADD CONSTRAINT "call_tool_uses_call_id_fkey" FOREIGN KEY ("call_id") REFERENCES "calls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ===========================================================================
-- Hand-written: keys, checks, Row-Level Security, narrow lookups (Prompt 6).
-- ===========================================================================

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['phone_numbers', 'voice_settings', 'calls', 'call_turns', 'call_tool_uses',
                           'call_webhook_events']
  LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE',
                   t, t || '_organization_id_fkey');
  END LOOP;
END $$;
ALTER TABLE calls ADD CONSTRAINT calls_contact_fkey FOREIGN KEY (contact_id) REFERENCES contacts(id);
ALTER TABLE calls ADD CONSTRAINT calls_enquiry_fkey FOREIGN KEY (enquiry_id) REFERENCES enquiries(id);
ALTER TABLE calls ADD CONSTRAINT calls_phone_number_fkey FOREIGN KEY (phone_number_id) REFERENCES phone_numbers(id) ON DELETE SET NULL;
ALTER TABLE calls ADD CONSTRAINT calls_advisor_session_fkey FOREIGN KEY (advisor_session_id) REFERENCES advisor_sessions(id);
ALTER TABLE phone_numbers ADD CONSTRAINT phone_numbers_connection_fkey FOREIGN KEY (connection_id) REFERENCES channel_connections(id);

ALTER TABLE phone_numbers ADD CONSTRAINT phone_numbers_e164_check CHECK (e164 ~ '^\+[1-9][0-9]{7,14}$');
-- The number series must fit the purpose (docs/setup/calling-rules-india.md).
ALTER TABLE phone_numbers ADD CONSTRAINT phone_numbers_series_check CHECK (
  (purpose = 'OUTBOUND_PROMOTIONAL' AND series = 'SERIES_140')
  OR (purpose = 'OUTBOUND_SERVICE' AND series IN ('SERIES_1600', 'MOBILE', 'LANDLINE'))
  OR (purpose = 'INBOUND_ADVISOR' AND series IN ('MOBILE', 'LANDLINE', 'TOLL_FREE', 'SERIES_1600')));
ALTER TABLE voice_settings ADD CONSTRAINT voice_settings_limits_check CHECK (
  recording_retention_days BETWEEN 1 AND 3650 AND max_call_minutes BETWEEN 2 AND 60
  AND silence_prompt_seconds BETWEEN 3 AND 30 AND silence_max_prompts BETWEEN 1 AND 5);
ALTER TABLE calls ADD CONSTRAINT calls_cost_check CHECK (
  telephony_minor >= 0 AND stt_minor >= 0 AND tts_minor >= 0 AND model_minor >= 0);
ALTER TABLE calls ADD CONSTRAINT calls_currency_check CHECK (currency = 'INR');
ALTER TABLE calls ADD CONSTRAINT calls_duration_check CHECK (duration_seconds IS NULL OR duration_seconds >= 0);

-- Company tables: plain company isolation.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['phone_numbers', 'voice_settings', 'call_webhook_events']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I TO eigen_app
      USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()))
      WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()))$p$, t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t || '_updated_at', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON phone_numbers TO eigen_app;
GRANT SELECT, INSERT, UPDATE ON voice_settings, call_webhook_events TO eigen_app;

-- Calls follow record visibility (ADR 0014): you see a call if you see its contact. Calls
-- with no contact yet: people who see the whole company, the person who started it, and
-- trusted code.
ALTER TABLE calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE calls FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON calls TO eigen_app
  USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()) AND (
      (contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = calls.contact_id))
      OR (contact_id IS NULL AND ((SELECT app_crm_scope()) = 'ALL'
          OR requested_by_user_id = app_current_user_id()))))
  WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()) AND (
      (contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = calls.contact_id))
      OR (contact_id IS NULL AND ((SELECT app_crm_scope()) = 'ALL'
          OR requested_by_user_id = app_current_user_id()))));
GRANT SELECT, INSERT, UPDATE ON calls TO eigen_app;
CREATE TRIGGER calls_updated_at BEFORE UPDATE ON calls FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['call_turns', 'call_tool_uses']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I TO eigen_app
      USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
             AND EXISTS (SELECT 1 FROM calls c WHERE c.id = %I.call_id))
      WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
             AND EXISTS (SELECT 1 FROM calls c WHERE c.id = %I.call_id))$p$, t, t, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO eigen_app', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t || '_updated_at', t);
  END LOOP;
END $$;

-- The AI advisor's database scope (ADR 0026) never reads call records or phone settings: the
-- voice gateway reads them with trusted code.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['phone_numbers', 'voice_settings', 'calls', 'call_turns', 'call_tool_uses',
                           'call_webhook_events']
  LOOP
    EXECUTE format('CREATE POLICY advisor_guard ON %I AS RESTRICTIVE TO eigen_app USING (NOT app_is_advisor()) WITH CHECK (NOT app_is_advisor())', t);
  END LOOP;
END $$;

-- Owner read for the narrow functions below.
CREATE POLICY owner_read ON phone_numbers FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY owner_read ON calls FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY owner_read ON voice_settings FOR SELECT TO CURRENT_USER USING (true);

-- An incoming call: which company owns the dialled number (ids and status only).
CREATE FUNCTION voice_number_lookup(p_e164 text)
  RETURNS TABLE (organization_id uuid, phone_number_id uuid, purpose "PhoneNumberPurpose", status "PhoneNumberStatus")
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT n.organization_id, n.id, n.purpose, n.status FROM phone_numbers n WHERE n.e164 = p_e164
  $$;

-- A call id (from room metadata) or room name (from a LiveKit webhook): which company.
CREATE FUNCTION voice_call_lookup(p_call_id uuid, p_room_name text)
  RETURNS TABLE (organization_id uuid, call_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT c.organization_id, c.id FROM calls c
     WHERE (p_call_id IS NOT NULL AND c.id = p_call_id)
        OR (p_room_name IS NOT NULL AND c.room_name = p_room_name)
     LIMIT 1
  $$;

-- A Plivo callback (provider call id): which company.
CREATE FUNCTION voice_provider_call_lookup(p_provider_call_id text)
  RETURNS TABLE (organization_id uuid, call_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT c.organization_id, c.id FROM calls c WHERE c.provider_call_id = p_provider_call_id LIMIT 1
  $$;

-- Recordings past their retention date (ids only).
CREATE FUNCTION voice_recordings_due(p_limit integer)
  RETURNS TABLE (organization_id uuid, call_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT c.organization_id, c.id FROM calls c
     WHERE c.recording_key IS NOT NULL AND c.recording_delete_at <= now()
     ORDER BY c.recording_delete_at LIMIT p_limit
  $$;

-- Calls that never reported their end (the agent or network dropped): ids only.
CREATE FUNCTION voice_stale_calls(p_minutes integer, p_limit integer)
  RETURNS TABLE (organization_id uuid, call_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT c.organization_id, c.id FROM calls c
     WHERE c.status IN ('RINGING', 'IN_PROGRESS')
       AND c.updated_at < now() - make_interval(mins => p_minutes)
     ORDER BY c.updated_at LIMIT p_limit
  $$;

-- Nightly reconciliation: ended calls whose after-call work never finished (ids only).
CREATE FUNCTION voice_reconciliation_report(p_limit integer)
  RETURNS TABLE (organization_id uuid, call_id uuid, problem text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT c.organization_id, c.id, 'after_call_missing' FROM calls c
     WHERE c.ended_at IS NOT NULL AND c.after_call_done_at IS NULL AND NOT c.test_mode
       AND c.ended_at < now() - interval '1 hour'
    UNION ALL
    SELECT c.organization_id, c.id, 'recording_overdue' FROM calls c
     WHERE c.recording_key IS NOT NULL AND c.recording_delete_at < now() - interval '1 day'
    LIMIT p_limit
  $$;

REVOKE ALL ON FUNCTION voice_number_lookup(text), voice_call_lookup(uuid, text),
  voice_provider_call_lookup(text), voice_recordings_due(integer), voice_stale_calls(integer, integer),
  voice_reconciliation_report(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION voice_number_lookup(text), voice_call_lookup(uuid, text),
  voice_provider_call_lookup(text), voice_recordings_due(integer), voice_stale_calls(integer, integer),
  voice_reconciliation_report(integer) TO eigen_app;
