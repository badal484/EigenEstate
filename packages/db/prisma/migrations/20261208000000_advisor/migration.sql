-- AI property advisor (Prompt 5). Generated table SQL first, then hand-written security.

-- CreateEnum
CREATE TYPE "AdvisorChannel" AS ENUM ('WHATSAPP', 'WEB_CHAT', 'PLAYGROUND', 'VOICE');

-- CreateEnum
CREATE TYPE "AdvisorReplyMode" AS ENUM ('AI_REPLIES', 'AI_DRAFTS', 'OFF');

-- CreateEnum
CREATE TYPE "AdvisorTone" AS ENUM ('FRIENDLY', 'FORMAL');

-- CreateEnum
CREATE TYPE "AdvisorSessionStatus" AS ENUM ('AI_ACTIVE', 'HUMAN', 'CLOSED');

-- CreateEnum
CREATE TYPE "AdvisorRole" AS ENUM ('CUSTOMER', 'ADVISOR', 'HUMAN', 'SYSTEM');

-- CreateEnum
CREATE TYPE "AdvisorMessageStatus" AS ENUM ('SENT', 'DRAFT', 'APPROVED', 'REJECTED', 'NOT_SENT');

-- CreateEnum
CREATE TYPE "AdvisorTurnStatus" AS ENUM ('PENDING', 'RUNNING', 'DONE', 'FAILED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "GroundingResult" AS ENUM ('NOT_NEEDED', 'PASSED', 'PASSED_ON_RETRY', 'FAILED');

-- CreateEnum
CREATE TYPE "KnowledgeSourceKind" AS ENUM ('FAQ', 'FILE', 'PROJECT');

-- CreateEnum
CREATE TYPE "KnowledgeStatus" AS ENUM ('PENDING', 'INDEXED', 'FAILED');

-- AlterTable
ALTER TABLE "crm_files" ADD COLUMN     "shareable" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "contacts" ADD COLUMN     "preferred_locale_source" TEXT NOT NULL DEFAULT 'DEFAULT';

-- CreateTable
CREATE TABLE "advisor_settings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "advisor_name" TEXT NOT NULL DEFAULT 'Asha',
    "tone" "AdvisorTone" NOT NULL DEFAULT 'FRIENDLY',
    "greeting" JSONB NOT NULL DEFAULT '{}',
    "languages" TEXT[] DEFAULT ARRAY['en', 'hi']::TEXT[],
    "working_days" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5, 6]::INTEGER[],
    "work_start_minute" INTEGER NOT NULL DEFAULT 600,
    "work_end_minute" INTEGER NOT NULL DEFAULT 1140,
    "human_reply_minutes" INTEGER NOT NULL DEFAULT 30,
    "whatsapp_mode" "AdvisorReplyMode" NOT NULL DEFAULT 'OFF',
    "web_chat_mode" "AdvisorReplyMode" NOT NULL DEFAULT 'OFF',
    "voice_mode" "AdvisorReplyMode" NOT NULL DEFAULT 'OFF',
    "handover_value_minor" BIGINT,
    "monthly_budget_minor" BIGINT NOT NULL DEFAULT 200000,
    "max_turns_per_hour" INTEGER NOT NULL DEFAULT 30,
    "max_cost_per_conversation_minor" BIGINT NOT NULL DEFAULT 5000,
    "topics_to_avoid" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "privacy_url" TEXT,
    "widget_color" TEXT NOT NULL DEFAULT '#4f46e5',
    "widget_logo_url" TEXT,
    "widget_site_key_id" UUID,
    "budget_alert_80_month" TEXT,
    "budget_alert_100_month" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "advisor_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_visit_slots" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "days" INTEGER[] DEFAULT ARRAY[0, 1, 2, 3, 4, 5, 6]::INTEGER[],
    "start_minute" INTEGER NOT NULL DEFAULT 600,
    "end_minute" INTEGER NOT NULL DEFAULT 1080,
    "slot_minutes" INTEGER NOT NULL DEFAULT 60,
    "max_per_slot" INTEGER NOT NULL DEFAULT 2,
    "host_user_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_visit_slots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "advisor_sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "channel" "AdvisorChannel" NOT NULL,
    "contact_id" UUID,
    "conversation_id" UUID,
    "widget_session_id" UUID,
    "tester_user_id" UUID,
    "status" "AdvisorSessionStatus" NOT NULL DEFAULT 'AI_ACTIVE',
    "human_user_id" UUID,
    "handover_reason" TEXT,
    "handover_summary" TEXT,
    "handed_over_at" TIMESTAMPTZ(3),
    "verified_at" TIMESTAMPTZ(3),
    "verified_by" TEXT,
    "locale" TEXT,
    "script" TEXT,
    "introduced_at" TIMESTAMPTZ(3),
    "unsure_streak" INTEGER NOT NULL DEFAULT 0,
    "abuse_warnings" INTEGER NOT NULL DEFAULT 0,
    "turn_count" INTEGER NOT NULL DEFAULT 0,
    "cost_minor" BIGINT NOT NULL DEFAULT 0,
    "last_customer_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "advisor_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "advisor_messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "role" "AdvisorRole" NOT NULL,
    "text" TEXT NOT NULL,
    "status" "AdvisorMessageStatus" NOT NULL DEFAULT 'SENT',
    "hub_message_id" UUID,
    "turn_id" UUID,
    "prompt_version" TEXT,
    "quick_replies" JSONB NOT NULL DEFAULT '[]',
    "media_key" TEXT,
    "media_type" TEXT,
    "media_name" TEXT,
    "feedback" TEXT,
    "feedback_note" TEXT,
    "feedback_by_user_id" UUID,
    "reviewed_by_user_id" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "advisor_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "advisor_turns" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "customer_message_id" UUID NOT NULL,
    "status" "AdvisorTurnStatus" NOT NULL DEFAULT 'PENDING',
    "model" TEXT,
    "prompt_version" TEXT,
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,
    "cache_read_tokens" INTEGER NOT NULL DEFAULT 0,
    "cost_minor" BIGINT NOT NULL DEFAULT 0,
    "duration_ms" INTEGER NOT NULL DEFAULT 0,
    "tool_calls" JSONB NOT NULL DEFAULT '[]',
    "tool_rounds" INTEGER NOT NULL DEFAULT 0,
    "grounding" "GroundingResult" NOT NULL DEFAULT 'NOT_NEEDED',
    "grounding_misses" JSONB NOT NULL DEFAULT '[]',
    "handover_reason" TEXT,
    "injection_detected" BOOLEAN NOT NULL DEFAULT false,
    "language" TEXT,
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "advisor_turns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_sources" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "kind" "KnowledgeSourceKind" NOT NULL,
    "title" TEXT NOT NULL,
    "locale" TEXT NOT NULL DEFAULT 'en',
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "shareable" BOOLEAN NOT NULL DEFAULT true,
    "status" "KnowledgeStatus" NOT NULL DEFAULT 'PENDING',
    "question" TEXT,
    "answer" TEXT,
    "file_name" TEXT,
    "content_type" TEXT,
    "size_bytes" INTEGER,
    "storage_key" TEXT,
    "project_id" UUID,
    "content_hash" TEXT,
    "error" TEXT,
    "indexed_at" TIMESTAMPTZ(3),
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_chunks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "locale" TEXT NOT NULL,
    "page" INTEGER,
    "position" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "embedding" extensions.vector(1024),
    "embedding_model" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_verifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "contact_id" UUID,
    "phone" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "verified_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "widget_sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "site_key_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "contact_id" UUID,
    "locale" TEXT,
    "consent_version" TEXT,
    "consent_at" TIMESTAMPTZ(3),
    "uploads" INTEGER NOT NULL DEFAULT 0,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "widget_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contact_suggestions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "contact_id" UUID NOT NULL,
    "field" TEXT NOT NULL,
    "current_value" JSONB,
    "suggested_value" JSONB NOT NULL,
    "source" "RequirementSource" NOT NULL,
    "status" "SuggestionStatus" NOT NULL DEFAULT 'PENDING',
    "resolved_by_user_id" UUID,
    "resolved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contact_suggestions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "advisor_settings_organization_id_key" ON "advisor_settings"("organization_id");

-- CreateIndex
CREATE INDEX "advisor_settings_organization_id_idx" ON "advisor_settings"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_visit_slots_project_id_key" ON "project_visit_slots"("project_id");

-- CreateIndex
CREATE INDEX "project_visit_slots_organization_id_idx" ON "project_visit_slots"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "advisor_sessions_conversation_id_key" ON "advisor_sessions"("conversation_id");

-- CreateIndex
CREATE INDEX "advisor_sessions_organization_id_idx" ON "advisor_sessions"("organization_id");

-- CreateIndex
CREATE INDEX "advisor_sessions_organization_id_created_at_idx" ON "advisor_sessions"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "advisor_sessions_contact_id_idx" ON "advisor_sessions"("contact_id");

-- CreateIndex
CREATE INDEX "advisor_messages_organization_id_idx" ON "advisor_messages"("organization_id");

-- CreateIndex
CREATE INDEX "advisor_messages_session_id_created_at_idx" ON "advisor_messages"("session_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "advisor_turns_customer_message_id_key" ON "advisor_turns"("customer_message_id");

-- CreateIndex
CREATE INDEX "advisor_turns_organization_id_idx" ON "advisor_turns"("organization_id");

-- CreateIndex
CREATE INDEX "advisor_turns_organization_id_created_at_idx" ON "advisor_turns"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "advisor_turns_status_created_at_idx" ON "advisor_turns"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_sources_project_id_key" ON "knowledge_sources"("project_id");

-- CreateIndex
CREATE INDEX "knowledge_sources_organization_id_idx" ON "knowledge_sources"("organization_id");

-- CreateIndex
CREATE INDEX "knowledge_chunks_organization_id_idx" ON "knowledge_chunks"("organization_id");

-- CreateIndex
CREATE INDEX "knowledge_chunks_source_id_idx" ON "knowledge_chunks"("source_id");

-- CreateIndex
CREATE INDEX "customer_verifications_organization_id_idx" ON "customer_verifications"("organization_id");

-- CreateIndex
CREATE INDEX "customer_verifications_session_id_idx" ON "customer_verifications"("session_id");

-- CreateIndex
CREATE UNIQUE INDEX "widget_sessions_token_hash_key" ON "widget_sessions"("token_hash");

-- CreateIndex
CREATE INDEX "widget_sessions_organization_id_idx" ON "widget_sessions"("organization_id");

-- CreateIndex
CREATE INDEX "contact_suggestions_organization_id_idx" ON "contact_suggestions"("organization_id");

-- CreateIndex
CREATE INDEX "contact_suggestions_contact_id_status_idx" ON "contact_suggestions"("contact_id", "status");

-- AddForeignKey
ALTER TABLE "advisor_messages" ADD CONSTRAINT "advisor_messages_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "advisor_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "advisor_turns" ADD CONSTRAINT "advisor_turns_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "advisor_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "knowledge_sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ===========================================================================
-- Hand-written part
-- ===========================================================================

-- The advisor is its own kind of actor in audit history.
ALTER TYPE "ActorType" ADD VALUE IF NOT EXISTS 'AI_ADVISOR';

-- Existing contacts with a non-English language were set by a person.
UPDATE contacts SET preferred_locale_source = 'USER' WHERE preferred_locale <> 'en';
ALTER TABLE contacts ADD CONSTRAINT contacts_locale_source_check
  CHECK (preferred_locale_source IN ('DEFAULT', 'USER', 'IMPORT', 'AI_ADVISOR'));

-- Company foreign keys (written here, not as Prisma relations).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['advisor_settings', 'project_visit_slots', 'advisor_sessions', 'advisor_messages',
                           'advisor_turns', 'knowledge_sources', 'knowledge_chunks', 'customer_verifications',
                           'widget_sessions', 'contact_suggestions']
  LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE',
                   t, t || '_organization_id_fkey');
  END LOOP;
END $$;
ALTER TABLE project_visit_slots ADD CONSTRAINT project_visit_slots_project_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;
ALTER TABLE knowledge_sources ADD CONSTRAINT knowledge_sources_project_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE;
ALTER TABLE advisor_sessions ADD CONSTRAINT advisor_sessions_contact_fkey FOREIGN KEY (contact_id) REFERENCES contacts(id);
ALTER TABLE contact_suggestions ADD CONSTRAINT contact_suggestions_contact_fkey FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE;
ALTER TABLE widget_sessions ADD CONSTRAINT widget_sessions_site_key_fkey FOREIGN KEY (site_key_id) REFERENCES lead_capture_keys(id) ON DELETE CASCADE;

ALTER TABLE advisor_settings ADD CONSTRAINT advisor_settings_minutes_check
  CHECK (work_start_minute BETWEEN 0 AND 1439 AND work_end_minute BETWEEN 1 AND 1440 AND work_start_minute < work_end_minute);
ALTER TABLE advisor_settings ADD CONSTRAINT advisor_settings_money_check
  CHECK (monthly_budget_minor >= 0 AND max_cost_per_conversation_minor >= 0 AND (handover_value_minor IS NULL OR handover_value_minor >= 0));
ALTER TABLE advisor_settings ADD CONSTRAINT advisor_settings_limits_check
  CHECK (max_turns_per_hour BETWEEN 1 AND 500 AND human_reply_minutes BETWEEN 1 AND 10080);
ALTER TABLE project_visit_slots ADD CONSTRAINT project_visit_slots_check
  CHECK (start_minute BETWEEN 0 AND 1439 AND end_minute BETWEEN 1 AND 1440 AND start_minute < end_minute
         AND slot_minutes BETWEEN 15 AND 480 AND max_per_slot BETWEEN 1 AND 100);
ALTER TABLE advisor_turns ADD CONSTRAINT advisor_turns_cost_check CHECK (cost_minor >= 0);
ALTER TABLE customer_verifications ADD CONSTRAINT customer_verifications_attempts_check CHECK (attempts BETWEEN 0 AND 10);

-- Search: vectors (cosine, HNSW) and full text ('simple' works for every Indian script).
ALTER TABLE knowledge_chunks ADD COLUMN search_text tsvector
  GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED;
CREATE INDEX knowledge_chunks_search_text ON knowledge_chunks USING gin (search_text);
CREATE INDEX knowledge_chunks_embedding ON knowledge_chunks
  USING hnsw (embedding extensions.vector_cosine_ops);

-- ---------------------------------------------------------------------------
-- The AI advisor as a database actor ("advisor"). Set by db.withAdvisor() with the
-- company, the ONE contact the conversation is about (may be empty for an anonymous visitor)
-- and the advisor session. It sees:
--   * that contact, and its enquiries, deals, site visits, bookings, phones, consents,
--     conversations and messages (all other person tables follow the contact's visibility);
--   * the company's public data: projects, towers, units, prices, payment plans, listings,
--     shareable files and shareable knowledge;
--   * nothing internal: notes, tasks, holds, team, partner firms and commissions, lead
--     registrations, imports, audit history, keys.
-- Enforced here (RLS), so a tool bug or a model asking for "all customers" cannot see more.
-- ---------------------------------------------------------------------------
CREATE FUNCTION app_current_contact_id() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.contact_id', true), '')::uuid $$;
CREATE FUNCTION app_current_advisor_session_id() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.advisor_session_id', true), '')::uuid $$;
CREATE FUNCTION app_is_advisor() RETURNS boolean
  LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('app.actor', true), '') = 'advisor' $$;
GRANT EXECUTE ON FUNCTION app_current_contact_id(), app_current_advisor_session_id(), app_is_advisor() TO eigen_app;

-- Membership/support check: the advisor needs an ACTIVE company and its session.
CREATE OR REPLACE FUNCTION app_org_access_ok() RETURNS boolean
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  DECLARE
    v_org   uuid := app_current_org_id();
    v_user  uuid := app_current_user_id();
    v_actor text := app_current_actor();
  BEGIN
    IF v_org IS NULL THEN
      RETURN false;
    END IF;
    IF v_actor = 'system' THEN
      RETURN true;
    END IF;
    IF v_actor = 'advisor' THEN
      RETURN app_current_advisor_session_id() IS NOT NULL AND EXISTS (
        SELECT 1 FROM organizations o WHERE o.id = v_org AND o.status = 'ACTIVE');
    END IF;
    IF v_user IS NULL THEN
      RETURN false;
    END IF;
    IF v_actor = 'member' THEN
      RETURN EXISTS (
        SELECT 1 FROM memberships m JOIN organizations o ON o.id = m.organization_id
         WHERE m.organization_id = v_org AND m.user_id = v_user
           AND m.status = 'ACTIVE' AND o.status = 'ACTIVE');
    END IF;
    IF v_actor = 'support' THEN
      RETURN app_is_platform_admin() AND EXISTS (
        SELECT 1 FROM support_access_grants g
         WHERE g.organization_id = v_org AND g.revoked_at IS NULL AND g.expires_at > now());
    END IF;
    RETURN false;
  END $$;

CREATE OR REPLACE FUNCTION app_crm_scope() RETURNS text
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  DECLARE
    v_actor text := app_current_actor();
    v_role text;
    v_scope text;
  BEGIN
    IF v_actor IN ('system', 'support') THEN RETURN 'ALL'; END IF;
    IF v_actor = 'advisor' THEN RETURN 'ADVISOR'; END IF;
    IF v_actor IS DISTINCT FROM 'member' THEN RETURN 'NONE'; END IF;
    SELECT m.role::text, m.manager_scope::text INTO v_role, v_scope
      FROM memberships m
     WHERE m.organization_id = app_current_org_id() AND m.user_id = app_current_user_id()
       AND m.status = 'ACTIVE';
    RETURN CASE
      WHEN v_role IN ('OWNER', 'ADMIN', 'VIEWER') THEN 'ALL'
      WHEN v_role = 'MANAGER' THEN CASE WHEN v_scope = 'TEAMS' THEN 'TEAM' ELSE 'ALL' END
      WHEN v_role = 'AGENT' THEN 'OWN'
      WHEN v_role = 'CHANNEL_PARTNER' THEN 'PARTNER'
      ELSE 'NONE' END;
  END $$;

-- Deals of the conversation's contact (deal_contacts is read by the owner role here).
CREATE POLICY owner_read ON deal_contacts FOR SELECT TO CURRENT_USER USING (true);
CREATE FUNCTION app_advisor_deal_ids() RETURNS uuid[]
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT coalesce(array_agg(dc.deal_id), ARRAY[]::uuid[]) FROM deal_contacts dc
     WHERE dc.organization_id = app_current_org_id() AND dc.contact_id = app_current_contact_id()
       AND app_is_advisor()
  $$;
REVOKE ALL ON FUNCTION app_advisor_deal_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_advisor_deal_ids() TO eigen_app;

-- The three scoped CRM tables get an extra (permissive) rule for the advisor.
CREATE POLICY advisor_scope ON contacts TO eigen_app
  USING (app_is_advisor() AND organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
         AND id = app_current_contact_id())
  WITH CHECK (app_is_advisor() AND organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
         AND id = app_current_contact_id());
CREATE POLICY advisor_scope ON enquiries TO eigen_app
  USING (app_is_advisor() AND organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
         AND contact_id = app_current_contact_id())
  WITH CHECK (app_is_advisor() AND organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
         AND contact_id = app_current_contact_id());
CREATE POLICY advisor_scope ON deals FOR SELECT TO eigen_app
  USING (app_is_advisor() AND organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
         AND id = ANY (app_advisor_deal_ids()));

-- Guards (RESTRICTIVE: they narrow every other rule). A guard test lists, for every company
-- table, either an advisor guard or a reason the advisor may read the whole table.
DO $$
DECLARE t text;
BEGIN
  -- Internal tables: the advisor sees nothing.
  FOREACH t IN ARRAY ARRAY['assignment_rules', 'attribution_evidence', 'channel_partner_firms',
      'conversation_notes', 'crm_tasks', 'holds', 'import_jobs', 'invitations', 'lead_registrations',
      'lead_capture_keys', 'memberships', 'organization_data_keys', 'privacy_requests', 'record_shares',
      'saved_views', 'support_access_grants', 'team_members', 'teams', 'webhook_events',
      'fake_provider_messages', 'email_deliveries', 'in_app_notifications', 'notification_preferences',
      'notification_digest_settings', 'advisor_sessions', 'advisor_messages', 'advisor_turns',
      'widget_sessions', 'enquiry_suggestions', 'contact_suggestions']
  LOOP
    EXECUTE format('CREATE POLICY advisor_guard ON %I AS RESTRICTIVE TO eigen_app USING (NOT app_is_advisor()) WITH CHECK (NOT app_is_advisor())', t);
  END LOOP;
  -- Written by the hub and events, never read back by the advisor.
  FOREACH t IN ARRAY ARRAY['audit_events', 'outbox_events', 'activities']
  LOOP
    EXECUTE format('CREATE POLICY advisor_guard ON %I AS RESTRICTIVE FOR SELECT TO eigen_app USING (NOT app_is_advisor())', t);
  END LOOP;
END $$;
-- Suggestions the advisor creates (requirement and language), never reads others.
DROP POLICY advisor_guard ON enquiry_suggestions;
DROP POLICY advisor_guard ON contact_suggestions;
CREATE POLICY advisor_guard ON enquiry_suggestions AS RESTRICTIVE FOR SELECT TO eigen_app
  USING (NOT app_is_advisor() OR status = 'PENDING');
CREATE POLICY advisor_guard_update ON enquiry_suggestions AS RESTRICTIVE FOR UPDATE TO eigen_app
  USING (NOT app_is_advisor());
CREATE POLICY advisor_guard ON contact_suggestions AS RESTRICTIVE FOR SELECT TO eigen_app
  USING (NOT app_is_advisor() OR status = 'PENDING');
CREATE POLICY advisor_guard_update ON contact_suggestions AS RESTRICTIVE FOR UPDATE TO eigen_app
  USING (NOT app_is_advisor());
-- Users: the advisor sees no team member (names and emails stay internal).
CREATE POLICY advisor_guard ON users AS RESTRICTIVE TO eigen_app USING (NOT app_is_advisor()) WITH CHECK (NOT app_is_advisor());
-- Files and knowledge: only what the company marked as shareable with customers.
CREATE POLICY advisor_guard ON crm_files AS RESTRICTIVE TO eigen_app
  USING (NOT app_is_advisor() OR (shareable AND entity_type <> 'PARTNER_FIRM'))
  WITH CHECK (NOT app_is_advisor());
CREATE POLICY advisor_guard ON knowledge_sources AS RESTRICTIVE TO eigen_app
  USING (NOT app_is_advisor() OR (shareable AND status = 'INDEXED'))
  WITH CHECK (NOT app_is_advisor());
CREATE POLICY advisor_guard ON knowledge_chunks AS RESTRICTIVE TO eigen_app
  USING (NOT app_is_advisor() OR EXISTS (SELECT 1 FROM knowledge_sources s WHERE s.id = knowledge_chunks.source_id))
  WITH CHECK (NOT app_is_advisor());
-- Company settings and public catalogue: read only for the advisor.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['projects', 'towers', 'units', 'price_lists', 'payment_plans',
      'payment_plan_milestones', 'listings', 'pipeline_stages', 'crm_settings', 'organizations',
      'advisor_settings', 'project_visit_slots', 'messaging_settings', 'channel_connections',
      'message_templates', 'template_versions', 'dnd_checks', 'suppressions']
  LOOP
    EXECUTE format('CREATE POLICY advisor_guard_write ON %I AS RESTRICTIVE FOR INSERT TO eigen_app WITH CHECK (NOT app_is_advisor())', t);
    EXECUTE format('CREATE POLICY advisor_guard_update ON %I AS RESTRICTIVE FOR UPDATE TO eigen_app USING (NOT app_is_advisor())', t);
  END LOOP;
END $$;
-- Verification codes: only for the advisor's own session (and trusted code).
-- (Policy below.)

-- ---------------------------------------------------------------------------
-- Row-Level Security for the new tables.
-- ---------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['advisor_settings', 'project_visit_slots', 'knowledge_sources', 'knowledge_chunks',
                           'widget_sessions']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I TO eigen_app
      USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()))
      WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()))$p$, t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t || '_updated_at', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON advisor_settings, project_visit_slots, widget_sessions TO eigen_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON knowledge_sources, knowledge_chunks TO eigen_app;

-- Advisor sessions follow record visibility: you see a conversation if you see its contact.
-- Anonymous web chats and playground tests: people who see the whole company, the person
-- who took the conversation over, the tester, and trusted code.
ALTER TABLE advisor_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE advisor_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON advisor_sessions TO eigen_app
  USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()) AND (
      (contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = advisor_sessions.contact_id))
      OR (contact_id IS NULL AND ((SELECT app_crm_scope()) = 'ALL'
          OR human_user_id = app_current_user_id() OR tester_user_id = app_current_user_id()))))
  WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()) AND (
      (contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = advisor_sessions.contact_id))
      OR (contact_id IS NULL AND ((SELECT app_crm_scope()) = 'ALL'
          OR human_user_id = app_current_user_id() OR tester_user_id = app_current_user_id()))));
GRANT SELECT, INSERT, UPDATE ON advisor_sessions TO eigen_app;
CREATE TRIGGER advisor_sessions_updated_at BEFORE UPDATE ON advisor_sessions FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['advisor_messages', 'advisor_turns']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I TO eigen_app
      USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
             AND EXISTS (SELECT 1 FROM advisor_sessions s WHERE s.id = %I.session_id))
      WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
             AND EXISTS (SELECT 1 FROM advisor_sessions s WHERE s.id = %I.session_id))$p$, t, t, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO eigen_app', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t || '_updated_at', t);
  END LOOP;
END $$;

-- Language suggestions follow the contact's visibility.
ALTER TABLE contact_suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE contact_suggestions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON contact_suggestions TO eigen_app
  USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
         AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_suggestions.contact_id))
  WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
         AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_suggestions.contact_id));
GRANT SELECT, INSERT, UPDATE ON contact_suggestions TO eigen_app;
CREATE TRIGGER contact_suggestions_updated_at BEFORE UPDATE ON contact_suggestions FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- One-time codes: never visible to team members; only the advisor session that asked for
-- them, and trusted code (widget endpoints).
ALTER TABLE customer_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_verifications FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON customer_verifications TO eigen_app
  USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
         AND (app_current_actor() = 'system' OR (app_is_advisor() AND session_id = app_current_advisor_session_id())))
  WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
         AND (app_current_actor() = 'system' OR (app_is_advisor() AND session_id = app_current_advisor_session_id())));
GRANT SELECT, INSERT, UPDATE ON customer_verifications TO eigen_app;
CREATE TRIGGER customer_verifications_updated_at BEFORE UPDATE ON customer_verifications FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Owner read for the narrow functions below.
CREATE POLICY owner_read ON advisor_turns FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY owner_read ON advisor_sessions FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY owner_read ON knowledge_sources FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY owner_read ON widget_sessions FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY owner_read ON advisor_settings FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY owner_read ON project_visit_slots FOR SELECT TO CURRENT_USER USING (true);

-- ---------------------------------------------------------------------------
-- Narrow functions (ids and counts only).
-- ---------------------------------------------------------------------------

-- AI turns waiting for the worker (customer messages on WhatsApp).
CREATE FUNCTION advisor_pending_turns(p_limit integer)
  RETURNS TABLE (organization_id uuid, turn_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT t.organization_id, t.id FROM advisor_turns t
     WHERE t.status = 'PENDING' OR (t.status = 'RUNNING' AND t.updated_at < now() - interval '5 minutes')
     ORDER BY t.created_at LIMIT p_limit
  $$;

-- Knowledge sources waiting to be indexed.
CREATE FUNCTION advisor_pending_knowledge(p_limit integer)
  RETURNS TABLE (organization_id uuid, source_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT s.organization_id, s.id FROM knowledge_sources s
     WHERE s.status = 'PENDING' ORDER BY s.updated_at LIMIT p_limit
  $$;

-- How many visits are booked per slot start for a project (counts only: the advisor cannot
-- see other customers' visits).
CREATE FUNCTION advisor_visit_slot_load(p_project uuid, p_from timestamptz, p_to timestamptz)
  RETURNS TABLE (scheduled_at timestamptz, visits integer)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT v.scheduled_at, count(*)::integer FROM site_visits v
     WHERE v.organization_id = app_current_org_id() AND v.project_id = p_project
       AND v.status = 'SCHEDULED' AND v.scheduled_at >= p_from AND v.scheduled_at < p_to
       AND (SELECT app_org_access_ok())
     GROUP BY v.scheduled_at
  $$;

-- Nightly reconciliation: advisor problems for a person to look at (ids only).
CREATE FUNCTION advisor_reconciliation_report(p_limit integer)
  RETURNS TABLE ("check" text, organization_id uuid, entity_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    (SELECT 'TURN_STUCK', t.organization_id, t.id FROM advisor_turns t
      WHERE t.status IN ('PENDING', 'RUNNING') AND t.updated_at < now() - interval '15 minutes'
      LIMIT p_limit)
    UNION ALL
    (SELECT 'TURN_FAILED', t.organization_id, t.id FROM advisor_turns t
      WHERE t.status = 'FAILED' AND t.updated_at > now() - interval '1 day' LIMIT p_limit)
    UNION ALL
    (SELECT 'KNOWLEDGE_FAILED', s.organization_id, s.id FROM knowledge_sources s
      WHERE s.status = 'FAILED' LIMIT p_limit)
    UNION ALL
    (SELECT 'KNOWLEDGE_PENDING', s.organization_id, s.id FROM knowledge_sources s
      WHERE s.status = 'PENDING' AND s.updated_at < now() - interval '1 hour' LIMIT p_limit)
    UNION ALL
    (SELECT 'HANDOVER_UNANSWERED', a.organization_id, a.id FROM advisor_sessions a
      WHERE a.status = 'HUMAN' AND a.handed_over_at < now() - interval '1 day'
        AND NOT EXISTS (SELECT 1 FROM advisor_messages m
                         WHERE m.session_id = a.id AND m.role = 'HUMAN' AND m.created_at > a.handed_over_at)
        AND (a.conversation_id IS NULL OR NOT EXISTS (
              SELECT 1 FROM messages x WHERE x.conversation_id = a.conversation_id
                 AND x.direction = 'OUTBOUND' AND x.created_by_user_id IS NOT NULL
                 AND x.created_at > a.handed_over_at))
      LIMIT p_limit)
  $$;
REVOKE ALL ON FUNCTION advisor_reconciliation_report(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION advisor_reconciliation_report(integer) TO eigen_app;

REVOKE ALL ON FUNCTION advisor_pending_turns(integer), advisor_pending_knowledge(integer),
  advisor_visit_slot_load(uuid, timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION advisor_pending_turns(integer), advisor_pending_knowledge(integer),
  advisor_visit_slot_load(uuid, timestamptz, timestamptz) TO eigen_app;
