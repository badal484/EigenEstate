-- Support and dashboards (Prompt 10): help centre, the Help assistant, support tickets, proactive
-- alerts, the incident banner, the buyers' service desk (requests, snags, complaints) and daily
-- dashboard summaries. See ADR 0055-0059.

-- Ticket numbers: one global series (numbers need not be gap-free, unlike invoices).
CREATE SEQUENCE support_ticket_number_seq START 1001;

-- CreateEnum
CREATE TYPE "PlatformStaffRole" AS ENUM ('SUPER_ADMIN', 'SUPPORT_LEAD', 'SUPPORT_AGENT', 'HELP_EDITOR');

-- CreateEnum
CREATE TYPE "HelpArticleStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "SupportTicketStatus" AS ENUM ('NEW', 'OPEN', 'WAITING_ON_CUSTOMER', 'RESOLVED', 'CLOSED', 'MERGED');

-- CreateEnum
CREATE TYPE "SupportPriority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "SupportTicketSource" AS ENUM ('ASSISTANT', 'FORM', 'EMAIL', 'PROACTIVE', 'STAFF', 'LIVE_CHAT', 'CALLBACK');

-- CreateEnum
CREATE TYPE "SupportAuthor" AS ENUM ('CUSTOMER', 'STAFF', 'ASSISTANT', 'SYSTEM');

-- CreateEnum
CREATE TYPE "SupportAttachmentStatus" AS ENUM ('PENDING_SCAN', 'CLEAN', 'INFECTED');

-- CreateEnum
CREATE TYPE "SupportCallbackStatus" AS ENUM ('REQUESTED', 'DONE', 'NO_ANSWER', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SupportAccessRequestStatus" AS ENUM ('REQUESTED', 'GRANTED', 'DECLINED');

-- CreateEnum
CREATE TYPE "ProactiveAlertStatus" AS ENUM ('OPEN', 'RESOLVED');

-- CreateEnum
CREATE TYPE "AlertSeverity" AS ENUM ('INFO', 'WARNING', 'SERIOUS');

-- CreateEnum
CREATE TYPE "ServiceRequestCategory" AS ENUM ('PAYMENT_QUERY', 'DOCUMENT_REQUEST', 'POSSESSION_AND_HANDOVER', 'SNAG_DEFECT', 'COMPLAINT', 'CANCELLATION_OR_REFUND_REQUEST', 'LOAN_SUPPORT', 'GENERAL');

-- CreateEnum
CREATE TYPE "ServiceRequestStatus" AS ENUM ('NEW', 'OPEN', 'WAITING_ON_BUYER', 'RESOLVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "ServiceRequestSource" AS ENUM ('WHATSAPP', 'WEB_CHAT', 'VOICE', 'EMAIL', 'STAFF');

-- CreateEnum
CREATE TYPE "ServiceAuthor" AS ENUM ('BUYER', 'STAFF', 'AI', 'SYSTEM');

-- CreateEnum
CREATE TYPE "SnagStatus" AS ENUM ('REPORTED', 'ACKNOWLEDGED', 'FIXED', 'VERIFIED_BY_BUYER', 'REJECTED');

-- AlterTable
ALTER TABLE "memberships" ADD COLUMN     "weekly_report" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "support_access_grants" ADD COLUMN     "ticket_id" UUID;

-- AlterTable
ALTER TABLE "platform_admins" ADD COLUMN     "chat_available" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "last_seen_at" TIMESTAMPTZ(3),
ADD COLUMN     "role" "PlatformStaffRole" NOT NULL DEFAULT 'SUPER_ADMIN';

-- AlterTable
ALTER TABLE "billing_plans" ADD COLUMN     "support_targets" JSONB NOT NULL DEFAULT '{"URGENT":4,"HIGH":8,"NORMAL":24,"LOW":48}';

-- CreateTable
CREATE TABLE "help_articles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "slug" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "features" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "plans" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "screens" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "HelpArticleStatus" NOT NULL DEFAULT 'DRAFT',
    "last_reviewed_on" DATE,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "help_articles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "help_article_translations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "article_id" UUID NOT NULL,
    "locale" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body_md" TEXT NOT NULL,
    "embedding" extensions.vector(1024),
    "embedding_model" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "help_article_translations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "help_feedback" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "article_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "organization_id" UUID,
    "helpful" BOOLEAN NOT NULL,
    "reason" TEXT,
    "locale" TEXT NOT NULL DEFAULT 'en',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "help_feedback_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_support_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "business_hours" JSONB NOT NULL DEFAULT '{"days":[1,2,3,4,5,6],"start":"09:30","end":"18:30"}',
    "holidays" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "auto_close_days" INTEGER NOT NULL DEFAULT 5,
    "support_email" TEXT NOT NULL DEFAULT 'support@eigen-estate.example.com',
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_support_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_tickets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "number" INTEGER NOT NULL DEFAULT nextval('support_ticket_number_seq'),
    "subject" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'GENERAL',
    "priority" "SupportPriority" NOT NULL DEFAULT 'NORMAL',
    "status" "SupportTicketStatus" NOT NULL DEFAULT 'NEW',
    "source" "SupportTicketSource" NOT NULL,
    "requester_user_id" UUID,
    "watcher_user_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "assignee_user_id" UUID,
    "plan_code" TEXT,
    "diagnosis" JSONB,
    "request_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "due_at" TIMESTAMPTZ(3),
    "warned_at" TIMESTAMPTZ(3),
    "breached_at" TIMESTAMPTZ(3),
    "first_responded_at" TIMESTAMPTZ(3),
    "last_customer_reply_at" TIMESTAMPTZ(3),
    "last_staff_reply_at" TIMESTAMPTZ(3),
    "resolved_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),
    "merged_into_id" UUID,
    "proactive_alert_id" UUID,
    "csat_score" INTEGER,
    "csat_comment" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_ticket_messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "author" "SupportAuthor" NOT NULL,
    "author_user_id" UUID,
    "internal" BOOLEAN NOT NULL DEFAULT false,
    "body" TEXT NOT NULL,
    "live_chat" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_ticket_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_attachments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "message_id" UUID,
    "file_name" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "storage_key" TEXT,
    "status" "SupportAttachmentStatus" NOT NULL DEFAULT 'PENDING_SCAN',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_callbacks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "phone" TEXT NOT NULL,
    "slot_at" TIMESTAMPTZ(3),
    "status" "SupportCallbackStatus" NOT NULL DEFAULT 'REQUESTED',
    "outcome" TEXT,
    "handled_by_user_id" UUID,
    "handled_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_callbacks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_access_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "requested_by_user_id" UUID NOT NULL,
    "hours" INTEGER NOT NULL DEFAULT 24,
    "reason" TEXT NOT NULL,
    "status" "SupportAccessRequestStatus" NOT NULL DEFAULT 'REQUESTED',
    "grant_id" UUID,
    "decided_by_user_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_access_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_assistant_turns" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "question" TEXT NOT NULL,
    "answer" TEXT,
    "tools" JSONB NOT NULL DEFAULT '[]',
    "links" JSONB NOT NULL DEFAULT '[]',
    "prompt_version" TEXT NOT NULL,
    "grounding" TEXT NOT NULL DEFAULT 'NOT_NEEDED',
    "cost_minor" BIGINT NOT NULL DEFAULT 0,
    "ticket_id" UUID,
    "locale" TEXT NOT NULL DEFAULT 'en',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_assistant_turns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_canned_replies" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "locale" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_canned_replies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "proactive_alerts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "severity" "AlertSeverity" NOT NULL DEFAULT 'WARNING',
    "status" "ProactiveAlertStatus" NOT NULL DEFAULT 'OPEN',
    "facts" JSONB NOT NULL DEFAULT '{}',
    "fix_link" TEXT NOT NULL,
    "permission" TEXT NOT NULL DEFAULT 'org.view',
    "occurrences" INTEGER NOT NULL DEFAULT 1,
    "first_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ(3),
    "ticket_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "proactive_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_incidents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "message" JSONB NOT NULL,
    "severity" "AlertSeverity" NOT NULL DEFAULT 'WARNING',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "ended_at" TIMESTAMPTZ(3),
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_incidents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_desk_settings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "targets" JSONB NOT NULL DEFAULT '{}',
    "business_hours" JSONB NOT NULL DEFAULT '{"days":[1,2,3,4,5,6],"start":"09:30","end":"18:30"}',
    "holidays" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "block_handover_on_snags" BOOLEAN NOT NULL DEFAULT false,
    "service_email" TEXT,
    "reference_prefix" TEXT NOT NULL,
    "next_number" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_desk_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "reference" TEXT NOT NULL,
    "contact_id" UUID NOT NULL,
    "deal_id" UUID,
    "booking_id" UUID,
    "unit_id" UUID,
    "category" "ServiceRequestCategory" NOT NULL,
    "priority" "SupportPriority" NOT NULL DEFAULT 'NORMAL',
    "status" "ServiceRequestStatus" NOT NULL DEFAULT 'NEW',
    "source" "ServiceRequestSource" NOT NULL,
    "subject" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "assignee_user_id" UUID,
    "due_at" TIMESTAMPTZ(3),
    "breached_at" TIMESTAMPTZ(3),
    "first_responded_at" TIMESTAMPTZ(3),
    "resolved_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),
    "flagged_at" TIMESTAMPTZ(3),
    "flag_terms" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "advisor_session_id" UUID,
    "created_by_user_id" UUID,
    "csat_score" INTEGER,
    "csat_comment" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_request_messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "author" "ServiceAuthor" NOT NULL,
    "author_user_id" UUID,
    "internal" BOOLEAN NOT NULL DEFAULT false,
    "body" TEXT NOT NULL,
    "document_id" UUID,
    "notification_message_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_request_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "snags" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "unit_id" UUID,
    "room" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" "SnagStatus" NOT NULL DEFAULT 'REPORTED',
    "assignee_user_id" UUID,
    "before_document_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "after_document_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "fixed_at" TIMESTAMPTZ(3),
    "verified_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "snags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dashboard_daily_stats" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "metric" TEXT NOT NULL,
    "owner_user_id" UUID,
    "project_id" UUID,
    "channel_partner_firm_id" UUID,
    "dimension" TEXT NOT NULL DEFAULT '',
    "value" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dashboard_daily_stats_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "help_articles_slug_key" ON "help_articles"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "help_article_translations_article_id_locale_key" ON "help_article_translations"("article_id", "locale");

-- CreateIndex
CREATE INDEX "help_feedback_article_id_idx" ON "help_feedback"("article_id");

-- CreateIndex
CREATE UNIQUE INDEX "support_tickets_number_key" ON "support_tickets"("number");

-- CreateIndex
CREATE INDEX "support_tickets_organization_id_idx" ON "support_tickets"("organization_id");

-- CreateIndex
CREATE INDEX "support_tickets_status_due_at_idx" ON "support_tickets"("status", "due_at");

-- CreateIndex
CREATE INDEX "support_ticket_messages_organization_id_idx" ON "support_ticket_messages"("organization_id");

-- CreateIndex
CREATE INDEX "support_ticket_messages_ticket_id_created_at_idx" ON "support_ticket_messages"("ticket_id", "created_at");

-- CreateIndex
CREATE INDEX "support_attachments_organization_id_idx" ON "support_attachments"("organization_id");

-- CreateIndex
CREATE INDEX "support_attachments_ticket_id_idx" ON "support_attachments"("ticket_id");

-- CreateIndex
CREATE INDEX "support_callbacks_organization_id_idx" ON "support_callbacks"("organization_id");

-- CreateIndex
CREATE INDEX "support_callbacks_status_slot_at_idx" ON "support_callbacks"("status", "slot_at");

-- CreateIndex
CREATE INDEX "support_access_requests_organization_id_idx" ON "support_access_requests"("organization_id");

-- CreateIndex
CREATE INDEX "support_assistant_turns_organization_id_idx" ON "support_assistant_turns"("organization_id");

-- CreateIndex
CREATE INDEX "support_assistant_turns_session_id_created_at_idx" ON "support_assistant_turns"("session_id", "created_at");

-- CreateIndex
CREATE INDEX "proactive_alerts_organization_id_idx" ON "proactive_alerts"("organization_id");

-- CreateIndex
CREATE INDEX "proactive_alerts_status_kind_idx" ON "proactive_alerts"("status", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "service_desk_settings_organization_id_key" ON "service_desk_settings"("organization_id");

-- CreateIndex
CREATE INDEX "service_desk_settings_organization_id_idx" ON "service_desk_settings"("organization_id");

-- CreateIndex
CREATE INDEX "service_requests_organization_id_idx" ON "service_requests"("organization_id");

-- CreateIndex
CREATE INDEX "service_requests_organization_id_status_idx" ON "service_requests"("organization_id", "status");

-- CreateIndex
CREATE INDEX "service_requests_contact_id_idx" ON "service_requests"("contact_id");

-- CreateIndex
CREATE UNIQUE INDEX "service_requests_organization_id_number_key" ON "service_requests"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "service_requests_organization_id_reference_key" ON "service_requests"("organization_id", "reference");

-- CreateIndex
CREATE INDEX "service_request_messages_organization_id_idx" ON "service_request_messages"("organization_id");

-- CreateIndex
CREATE INDEX "service_request_messages_request_id_created_at_idx" ON "service_request_messages"("request_id", "created_at");

-- CreateIndex
CREATE INDEX "snags_organization_id_idx" ON "snags"("organization_id");

-- CreateIndex
CREATE INDEX "snags_request_id_idx" ON "snags"("request_id");

-- CreateIndex
CREATE INDEX "snags_unit_id_idx" ON "snags"("unit_id");

-- CreateIndex
CREATE INDEX "dashboard_daily_stats_organization_id_day_metric_idx" ON "dashboard_daily_stats"("organization_id", "day", "metric");


-- =============================================================================
-- Hand-written: keys, Row-Level Security, grants, triggers and narrow functions.
-- =============================================================================

ALTER TABLE support_tickets ADD CONSTRAINT support_tickets_org_fk FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE support_ticket_messages ADD CONSTRAINT support_ticket_messages_ticket_fk FOREIGN KEY (ticket_id) REFERENCES support_tickets(id) ON DELETE CASCADE;
ALTER TABLE support_attachments ADD CONSTRAINT support_attachments_ticket_fk FOREIGN KEY (ticket_id) REFERENCES support_tickets(id) ON DELETE CASCADE;
ALTER TABLE support_callbacks ADD CONSTRAINT support_callbacks_ticket_fk FOREIGN KEY (ticket_id) REFERENCES support_tickets(id) ON DELETE CASCADE;
ALTER TABLE support_access_requests ADD CONSTRAINT support_access_requests_ticket_fk FOREIGN KEY (ticket_id) REFERENCES support_tickets(id) ON DELETE CASCADE;
ALTER TABLE support_assistant_turns ADD CONSTRAINT support_assistant_turns_org_fk FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE proactive_alerts ADD CONSTRAINT proactive_alerts_org_fk FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE help_article_translations ADD CONSTRAINT help_article_translations_article_fk FOREIGN KEY (article_id) REFERENCES help_articles(id) ON DELETE CASCADE;
ALTER TABLE help_feedback ADD CONSTRAINT help_feedback_article_fk FOREIGN KEY (article_id) REFERENCES help_articles(id) ON DELETE CASCADE;
ALTER TABLE service_desk_settings ADD CONSTRAINT service_desk_settings_org_fk FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE service_requests ADD CONSTRAINT service_requests_org_fk FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE service_requests ADD CONSTRAINT service_requests_contact_fk FOREIGN KEY (contact_id) REFERENCES contacts(id);
ALTER TABLE service_request_messages ADD CONSTRAINT service_request_messages_request_fk FOREIGN KEY (request_id) REFERENCES service_requests(id) ON DELETE CASCADE;
ALTER TABLE snags ADD CONSTRAINT snags_request_fk FOREIGN KEY (request_id) REFERENCES service_requests(id) ON DELETE CASCADE;
ALTER TABLE dashboard_daily_stats ADD CONSTRAINT dashboard_daily_stats_org_fk FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;

ALTER TABLE support_tickets ADD CONSTRAINT support_tickets_csat CHECK (csat_score IS NULL OR csat_score BETWEEN 1 AND 5);
ALTER TABLE service_requests ADD CONSTRAINT service_requests_csat CHECK (csat_score IS NULL OR csat_score BETWEEN 1 AND 5);
ALTER TABLE service_desk_settings ADD CONSTRAINT service_desk_prefix CHECK (reference_prefix ~ '^[A-Z]{1,3}$');
ALTER TABLE platform_support_settings ADD CONSTRAINT platform_support_settings_one_row CHECK (id = 1);
INSERT INTO platform_support_settings (id) VALUES (1);

-- One OPEN alert per problem (the job updates it instead of opening another).
CREATE UNIQUE INDEX proactive_alerts_one_open ON proactive_alerts (organization_id, dedupe_key) WHERE status = 'OPEN';
-- One summary row per day, metric and dimensions.
CREATE UNIQUE INDEX dashboard_daily_stats_one_row ON dashboard_daily_stats
  (organization_id, day, metric, dimension, owner_user_id, project_id, channel_partner_firm_id) NULLS NOT DISTINCT;
-- Help search: words (any language, 'simple') plus vectors.
ALTER TABLE help_article_translations ADD COLUMN search tsvector
  GENERATED ALWAYS AS (to_tsvector('simple', title || ' ' || body_md)) STORED;
CREATE INDEX help_article_translations_search ON help_article_translations USING gin (search);

-- Staff (platform admins) outside any company context.
CREATE FUNCTION app_is_staff_user() RETURNS boolean
  LANGUAGE sql STABLE AS $$ SELECT app_current_actor() = 'user' AND app_is_platform_admin() $$;
GRANT EXECUTE ON FUNCTION app_is_staff_user() TO eigen_app;

-- ---------------------------------------------------------------- platform content
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['help_articles', 'help_article_translations', 'support_canned_replies',
      'platform_incidents', 'platform_support_settings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY staff_write ON %I TO eigen_app USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin())', t);
    EXECUTE format('CREATE POLICY owner_all ON %I TO CURRENT_USER USING (true) WITH CHECK (true)', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t || '_updated_at', t);
  END LOOP;
END $$;
-- Everyone signed in reads published articles, the active banner and the settings.
CREATE POLICY everyone_read ON help_articles FOR SELECT TO eigen_app USING (status = 'PUBLISHED');
CREATE POLICY everyone_read ON help_article_translations FOR SELECT TO eigen_app
  USING (EXISTS (SELECT 1 FROM help_articles a WHERE a.id = article_id));
CREATE POLICY everyone_read ON platform_incidents FOR SELECT TO eigen_app USING (active);
CREATE POLICY everyone_read ON platform_support_settings FOR SELECT TO eigen_app USING (true);
GRANT SELECT, INSERT, UPDATE ON help_articles, help_article_translations, platform_incidents TO eigen_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON support_canned_replies TO eigen_app;
GRANT SELECT, UPDATE ON platform_support_settings TO eigen_app;

ALTER TABLE help_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE help_feedback FORCE ROW LEVEL SECURITY;
CREATE POLICY own_insert ON help_feedback FOR INSERT TO eigen_app WITH CHECK (user_id = app_current_user_id());
CREATE POLICY staff_read ON help_feedback FOR SELECT TO eigen_app USING (app_is_platform_admin());
CREATE POLICY owner_all ON help_feedback TO CURRENT_USER USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON help_feedback TO eigen_app;
CREATE TRIGGER help_feedback_updated_at BEFORE UPDATE ON help_feedback FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------- company-linked support tables
-- Members (and the worker) see their own company's rows; staff see support rows of every
-- company (tickets are the shared channel). Staff never see the company's OTHER data without
-- a grant: those tables keep their own policies.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['support_tickets', 'support_ticket_messages', 'support_attachments',
      'support_callbacks', 'support_access_requests', 'support_assistant_turns', 'proactive_alerts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO eigen_app USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok())) WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()))', t);
    EXECUTE format('CREATE POLICY staff_all ON %I TO eigen_app USING (app_is_staff_user()) WITH CHECK (app_is_staff_user())', t);
    EXECUTE format('CREATE POLICY advisor_guard ON %I AS RESTRICTIVE TO eigen_app USING (NOT app_is_advisor()) WITH CHECK (NOT app_is_advisor())', t);
    EXECUTE format('CREATE POLICY owner_all ON %I TO CURRENT_USER USING (true) WITH CHECK (true)', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t || '_updated_at', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO eigen_app', t);
  END LOOP;
END $$;
-- Internal staff notes are never visible to the company (only staff and the worker).
CREATE POLICY internal_hidden ON support_ticket_messages AS RESTRICTIVE TO eigen_app
  USING (NOT internal OR app_current_actor() IN ('user', 'system'))
  WITH CHECK (NOT internal OR app_current_actor() IN ('user', 'system'));
-- A person sees only their own Help assistant conversations.
CREATE POLICY own_turns ON support_assistant_turns AS RESTRICTIVE TO eigen_app
  USING (app_current_actor() <> 'member' OR user_id = app_current_user_id())
  WITH CHECK (app_current_actor() <> 'member' OR user_id = app_current_user_id());

-- ---------------------------------------------------------------- service desk (company-owned)
ALTER TABLE service_desk_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_desk_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON service_desk_settings TO eigen_app
  USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()))
  WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()));
-- The advisor reads the settings (promised response time) but never changes them; reference
-- numbers come from service_request_next_number().
CREATE POLICY advisor_scope ON service_desk_settings AS RESTRICTIVE FOR UPDATE TO eigen_app
  USING (NOT app_is_advisor()) WITH CHECK (NOT app_is_advisor());
CREATE POLICY advisor_scope_insert ON service_desk_settings AS RESTRICTIVE FOR INSERT TO eigen_app
  WITH CHECK (NOT app_is_advisor());
CREATE POLICY owner_all ON service_desk_settings TO CURRENT_USER USING (true) WITH CHECK (true);
CREATE TRIGGER service_desk_settings_updated_at BEFORE UPDATE ON service_desk_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();
GRANT SELECT, INSERT, UPDATE ON service_desk_settings TO eigen_app;

-- Requests follow the record visibility rule (ADR 0014): visible to everyone with ALL scope,
-- to the assignee (and their manager's TEAM scope), and to anyone who can see the buyer.
ALTER TABLE service_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON service_requests TO eigen_app
  USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()) AND NOT app_is_advisor() AND (
      (SELECT app_crm_scope()) = 'ALL'
      OR assignee_user_id = app_current_user_id()
      OR ((SELECT app_crm_scope()) = 'TEAM' AND assignee_user_id IN (SELECT unnest(app_team_user_ids())))
      OR EXISTS (SELECT 1 FROM contacts c WHERE c.id = service_requests.contact_id)))
  WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()) AND NOT app_is_advisor() AND (
      (SELECT app_crm_scope()) = 'ALL'
      OR assignee_user_id = app_current_user_id()
      OR ((SELECT app_crm_scope()) = 'TEAM' AND assignee_user_id IN (SELECT unnest(app_team_user_ids())))
      OR EXISTS (SELECT 1 FROM contacts c WHERE c.id = service_requests.contact_id)));
-- The AI advisor: only the verified buyer's own requests.
CREATE POLICY advisor_scope ON service_requests TO eigen_app
  USING (app_is_advisor() AND organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
         AND contact_id = app_current_contact_id())
  WITH CHECK (app_is_advisor() AND organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
         AND contact_id = app_current_contact_id());
CREATE POLICY owner_all ON service_requests TO CURRENT_USER USING (true) WITH CHECK (true);
CREATE TRIGGER service_requests_updated_at BEFORE UPDATE ON service_requests FOR EACH ROW EXECUTE FUNCTION set_updated_at();
GRANT SELECT, INSERT, UPDATE ON service_requests TO eigen_app;

-- Children follow their request (the subquery is itself filtered by the request's policy).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['service_request_messages', 'snags'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO eigen_app USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()) AND EXISTS (SELECT 1 FROM service_requests r WHERE r.id = %I.request_id)) WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()) AND EXISTS (SELECT 1 FROM service_requests r WHERE r.id = %I.request_id))', t, t, t);
    EXECUTE format('CREATE POLICY owner_all ON %I TO CURRENT_USER USING (true) WITH CHECK (true)', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t || '_updated_at', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO eigen_app', t);
  END LOOP;
END $$;
-- The advisor never sees internal notes.
CREATE POLICY advisor_scope ON service_request_messages AS RESTRICTIVE TO eigen_app
  USING (NOT app_is_advisor() OR NOT internal) WITH CHECK (NOT app_is_advisor() OR NOT internal);
CREATE POLICY advisor_scope ON snags AS RESTRICTIVE TO eigen_app
  USING (true) WITH CHECK (NOT app_is_advisor() OR status = 'REPORTED');

-- ---------------------------------------------------------------- dashboard summaries
ALTER TABLE dashboard_daily_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE dashboard_daily_stats FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON dashboard_daily_stats TO eigen_app
  USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()) AND (
      app_current_actor() = 'system'
      OR (SELECT app_crm_scope()) = 'ALL'
      OR owner_user_id = app_current_user_id()
      OR ((SELECT app_crm_scope()) = 'TEAM' AND owner_user_id IN (SELECT unnest(app_team_user_ids())))
      OR ((SELECT app_crm_scope()) = 'PARTNER' AND channel_partner_firm_id = (SELECT app_partner_firm_id()))))
  WITH CHECK (organization_id = app_current_org_id() AND app_current_actor() = 'system');
CREATE POLICY advisor_guard ON dashboard_daily_stats AS RESTRICTIVE TO eigen_app
  USING (NOT app_is_advisor()) WITH CHECK (NOT app_is_advisor());
CREATE POLICY owner_all ON dashboard_daily_stats TO CURRENT_USER USING (true) WITH CHECK (true);
CREATE TRIGGER dashboard_daily_stats_updated_at BEFORE UPDATE ON dashboard_daily_stats FOR EACH ROW EXECUTE FUNCTION set_updated_at();
GRANT SELECT, INSERT, UPDATE, DELETE ON dashboard_daily_stats TO eigen_app;

-- Every company gets service desk settings (reference prefix from its name).
CREATE FUNCTION service_desk_settings_for_new_org() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DECLARE v_prefix text := upper(left(regexp_replace(NEW.name, '[^A-Za-z]', '', 'g'), 3));
  BEGIN
    IF v_prefix = '' THEN v_prefix := 'SR'; END IF;
    INSERT INTO service_desk_settings (organization_id, reference_prefix) VALUES (NEW.id, v_prefix)
      ON CONFLICT (organization_id) DO NOTHING;
    RETURN NEW;
  END $$;
CREATE TRIGGER organizations_service_desk AFTER INSERT ON organizations
  FOR EACH ROW EXECUTE FUNCTION service_desk_settings_for_new_org();
INSERT INTO service_desk_settings (organization_id, reference_prefix)
  SELECT id, COALESCE(NULLIF(upper(left(regexp_replace(name, '[^A-Za-z]', '', 'g'), 3)), ''), 'SR')
    FROM organizations ON CONFLICT (organization_id) DO NOTHING;

-- ---------------------------------------------------------------- narrow functions
-- The next reference number of the current company (row-locked, so parallel requests never
-- share one). Works in any company context, the advisor's included.
CREATE FUNCTION service_request_next_number() RETURNS TABLE (number integer, prefix text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DECLARE v_org uuid := app_current_org_id();
  BEGIN
    IF v_org IS NULL OR NOT app_org_access_ok() THEN
      RAISE EXCEPTION 'no company context' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN QUERY
      UPDATE service_desk_settings s SET next_number = s.next_number + 1
       WHERE s.organization_id = v_org
       RETURNING s.next_number - 1, s.reference_prefix;
  END $$;

-- Company names for the staff ticket queues (staff only; names, nothing else).
CREATE FUNCTION platform_organization_names(p_ids uuid[]) RETURNS TABLE (id uuid, name text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT o.id, o.name FROM organizations o
     WHERE o.id = ANY(p_ids) AND app_is_platform_admin()
  $$;
GRANT EXECUTE ON FUNCTION platform_organization_names(uuid[]) TO eigen_app;

-- A person turns their own Monday email on or off (only their own membership row).
CREATE FUNCTION set_weekly_report(p_enabled boolean) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  BEGIN
    UPDATE memberships SET weekly_report = p_enabled
     WHERE user_id = app_current_user_id() AND organization_id = app_current_org_id();
  END $$;
GRANT EXECUTE ON FUNCTION set_weekly_report(boolean) TO eigen_app;

-- Live chat presence: is any support person available now (yes or no only)?
CREATE FUNCTION support_staff_available(p_since timestamptz) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT EXISTS (SELECT 1 FROM platform_admins p
                    WHERE p.status = 'ACTIVE' AND p.chat_available AND p.last_seen_at > p_since)
  $$;

-- Staff actions on support: checks the person is staff and writes the platform audit row.
CREATE FUNCTION support_staff_audit(p_action text, p_org uuid, p_metadata jsonb) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  BEGIN
    IF p_action !~ '^platform\.(support|helpcentre|incident|dashboard)\.[a-z_.]+$' THEN
      RAISE EXCEPTION 'not a support action' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    PERFORM platform_require_admin(p_action, p_org, p_metadata);
  END $$;

-- The staff member's platform role (NULL: not staff).
CREATE FUNCTION app_platform_role() RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT p.role::text FROM platform_admins p
     WHERE p.user_id = app_current_user_id() AND p.status = 'ACTIVE'
  $$;

-- Active companies, for the worker's per-company jobs (ids only).
CREATE FUNCTION support_active_organizations(p_limit integer) RETURNS TABLE (organization_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT o.id FROM organizations o WHERE o.status = 'ACTIVE' ORDER BY o.created_at LIMIT p_limit
  $$;

-- Tickets that need the clock: breaching soon, breached, or quiet long enough to close.
CREATE FUNCTION support_tickets_due(p_now timestamptz, p_close_before timestamptz, p_limit integer)
  RETURNS TABLE (organization_id uuid, id uuid, reason text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT t.organization_id, t.id, 'TIMER' FROM support_tickets t
     WHERE t.status IN ('NEW', 'OPEN') AND t.due_at IS NOT NULL AND t.breached_at IS NULL
       AND t.due_at < p_now + interval '1 hour'
    UNION ALL
    SELECT t.organization_id, t.id, 'AUTO_CLOSE' FROM support_tickets t
     WHERE (t.status = 'RESOLVED' AND t.resolved_at < p_close_before)
        OR (t.status = 'WAITING_ON_CUSTOMER' AND t.last_staff_reply_at < p_close_before)
    LIMIT p_limit
  $$;

-- Live chat presence: a staff member marks themself available (and seen now).
CREATE FUNCTION support_staff_presence(p_available boolean) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  BEGIN
    UPDATE platform_admins SET chat_available = p_available, last_seen_at = now()
     WHERE user_id = app_current_user_id() AND status = 'ACTIVE';
  END $$;
GRANT EXECUTE ON FUNCTION support_staff_presence(boolean) TO eigen_app;

-- Ticket attachments waiting for the virus scan (worker).
CREATE FUNCTION support_attachments_pending(p_limit integer)
  RETURNS TABLE (organization_id uuid, id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT a.organization_id, a.id FROM support_attachments a
     WHERE a.status = 'PENDING_SCAN' AND a.storage_key IS NOT NULL
     ORDER BY a.created_at LIMIT p_limit
  $$;
GRANT EXECUTE ON FUNCTION support_attachments_pending(integer) TO eigen_app;

CREATE FUNCTION service_requests_due(p_now timestamptz, p_limit integer)
  RETURNS TABLE (organization_id uuid, id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT r.organization_id, r.id FROM service_requests r
     WHERE r.status IN ('NEW', 'OPEN') AND r.breached_at IS NULL AND r.due_at < p_now
     LIMIT p_limit
  $$;

-- Inbound support email: the sender's user id and their active companies (ids only).
CREATE FUNCTION support_email_sender(p_email text)
  RETURNS TABLE (user_id uuid, organization_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT u.id, m.organization_id FROM users u
      JOIN memberships m ON m.user_id = u.id AND m.status = 'ACTIVE'
     WHERE lower(u.email) = lower(p_email)
     ORDER BY m.created_at
  $$;

-- Inbound service email: which company owns this service address (id only).
CREATE FUNCTION service_desk_org_for_email(p_address text) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT s.organization_id FROM service_desk_settings s
     WHERE lower(s.service_email) = lower(p_address) LIMIT 1
  $$;

-- Owners and managers who want the Monday summary (ids only; the worker sends per company).
CREATE FUNCTION weekly_report_recipients(p_org uuid)
  RETURNS TABLE (user_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT m.user_id FROM memberships m
     WHERE m.organization_id = p_org AND m.status = 'ACTIVE' AND m.weekly_report
       AND m.role IN ('OWNER', 'ADMIN', 'MANAGER')
  $$;

-- The platform dashboard: counts across companies, numbers only (staff only, audited).
CREATE FUNCTION platform_support_dashboard(p_since timestamptz)
  RETURNS TABLE (metric text, dimension text, value bigint)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  BEGIN
    PERFORM platform_require_admin('platform.dashboard.viewed', NULL, '{}'::jsonb);
    RETURN QUERY
      SELECT 'companies_active', '', count(*) FROM organizations WHERE status = 'ACTIVE'
      UNION ALL SELECT 'signups', '', count(*) FROM organizations WHERE created_at >= p_since
      UNION ALL SELECT 'billing_status', a.status::text, count(*) FROM billing_accounts a GROUP BY a.status
      UNION ALL SELECT 'plans', p.code, count(*) FROM billing_accounts a JOIN billing_plans p ON p.id = a.plan_id GROUP BY p.code
      UNION ALL SELECT 'unpaid_invoices', '', count(*) FROM invoices i WHERE i.kind = 'INVOICE' AND i.status = 'ISSUED'
      UNION ALL SELECT 'unpaid_minor', '', COALESCE(sum(i.total_minor), 0)::bigint FROM invoices i WHERE i.kind = 'INVOICE' AND i.status = 'ISSUED'
      UNION ALL SELECT 'usage', u.meter::text, COALESCE(sum(u.quantity), 0)::bigint FROM usage_records u WHERE u.occurred_at >= p_since GROUP BY u.meter
      UNION ALL SELECT 'tickets', t.status::text, count(*) FROM support_tickets t WHERE t.created_at >= p_since GROUP BY t.status
      UNION ALL SELECT 'tickets_breached', '', count(*) FROM support_tickets t WHERE t.created_at >= p_since AND t.breached_at IS NOT NULL
      UNION ALL SELECT 'first_response_minutes', '', COALESCE(avg(extract(epoch FROM t.first_responded_at - t.created_at) / 60), 0)::bigint
                  FROM support_tickets t WHERE t.created_at >= p_since AND t.first_responded_at IS NOT NULL
      UNION ALL SELECT 'assistant_sessions', '', count(DISTINCT s.session_id) FROM support_assistant_turns s WHERE s.created_at >= p_since
      UNION ALL SELECT 'assistant_deflected', '', count(DISTINCT s.session_id) FROM support_assistant_turns s
                  WHERE s.created_at >= p_since AND NOT EXISTS (SELECT 1 FROM support_assistant_turns x WHERE x.session_id = s.session_id AND x.ticket_id IS NOT NULL)
      UNION ALL SELECT 'assistant_cost_minor', '', COALESCE(sum(s.cost_minor), 0)::bigint FROM support_assistant_turns s WHERE s.created_at >= p_since
      UNION ALL SELECT 'alerts', a.kind, count(*) FROM proactive_alerts a WHERE a.first_seen_at >= p_since GROUP BY a.kind
      UNION ALL SELECT 'alerts_open_companies', a.kind, count(DISTINCT a.organization_id) FROM proactive_alerts a WHERE a.status = 'OPEN' GROUP BY a.kind;
  END $$;

GRANT EXECUTE ON FUNCTION support_staff_audit(text, uuid, jsonb), app_platform_role(),
  service_request_next_number(), support_staff_available(timestamptz),
  support_active_organizations(integer), support_tickets_due(timestamptz, timestamptz, integer),
  service_requests_due(timestamptz, integer), support_email_sender(text),
  service_desk_org_for_email(text), weekly_report_recipients(uuid),
  platform_support_dashboard(timestamptz) TO eigen_app;
GRANT USAGE ON SEQUENCE support_ticket_number_seq TO eigen_app;
