-- CreateEnum
CREATE TYPE "DataKeyStatus" AS ENUM ('ACTIVE', 'RETIRED');

-- CreateEnum
CREATE TYPE "MessageChannel" AS ENUM ('EMAIL', 'WHATSAPP', 'SMS', 'IN_APP', 'VOICE');

-- CreateEnum
CREATE TYPE "MessagePurpose" AS ENUM ('SERVICE', 'MARKETING', 'ACCOUNT');

-- CreateEnum
CREATE TYPE "MessageDirection" AS ENUM ('OUTBOUND', 'INBOUND');

-- CreateEnum
CREATE TYPE "MessageRecipientType" AS ENUM ('CONTACT', 'USER', 'EMAIL_ADDRESS');

-- CreateEnum
CREATE TYPE "MessageStatus" AS ENUM ('SCHEDULED', 'QUEUED', 'SENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'BLOCKED', 'SKIPPED', 'CANCELLED', 'RECEIVED');

-- CreateEnum
CREATE TYPE "MessagePriority" AS ENUM ('NORMAL', 'URGENT');

-- CreateEnum
CREATE TYPE "ConnectionProvider" AS ENUM ('FAKE', 'SMTP', 'SES', 'META', 'PLIVO');

-- CreateEnum
CREATE TYPE "ConnectionStatus" AS ENUM ('ACTIVE', 'PAUSED', 'DISCONNECTED');

-- CreateEnum
CREATE TYPE "CircuitState" AS ENUM ('CLOSED', 'OPEN', 'HALF_OPEN');

-- CreateEnum
CREATE TYPE "TemplateApprovalStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'PAUSED');

-- CreateEnum
CREATE TYPE "WhatsappCategory" AS ENUM ('UTILITY', 'MARKETING', 'AUTHENTICATION');

-- CreateEnum
CREATE TYPE "DltContentType" AS ENUM ('TRANSACTIONAL', 'SERVICE_IMPLICIT', 'SERVICE_EXPLICIT', 'PROMOTIONAL');

-- CreateEnum
CREATE TYPE "ConversationStatus" AS ENUM ('OPEN', 'PENDING', 'CLOSED');

-- CreateEnum
CREATE TYPE "WebhookEventStatus" AS ENUM ('RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED');

-- CreateEnum
CREATE TYPE "NotificationKind" AS ENUM ('LEAD_ASSIGNED', 'SITE_VISIT_SOON', 'TASK_DUE', 'CUSTOMER_MESSAGE', 'MESSAGE_FAILED', 'SYSTEM_ALERT');

-- CreateEnum
CREATE TYPE "NotificationDelivery" AS ENUM ('IN_APP', 'EMAIL', 'BOTH', 'DIGEST');

-- CreateTable
CREATE TABLE "organization_data_keys" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "wrapped_key" TEXT NOT NULL,
    "master_key_version" INTEGER NOT NULL,
    "status" "DataKeyStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organization_data_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messaging_settings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "allow_urgent_in_quiet_hours" BOOLEAN NOT NULL DEFAULT false,
    "retention_days" INTEGER NOT NULL DEFAULT 180,
    "fallback_enabled" BOOLEAN NOT NULL DEFAULT true,
    "dev_clock_offset_minutes" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "messaging_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "channel_connections" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "channel" "MessageChannel" NOT NULL,
    "provider" "ConnectionProvider" NOT NULL,
    "name" TEXT NOT NULL,
    "status" "ConnectionStatus" NOT NULL DEFAULT 'ACTIVE',
    "settings" JSONB NOT NULL DEFAULT '{}',
    "encrypted_secrets" JSONB NOT NULL DEFAULT '{}',
    "secret_hints" JSONB NOT NULL DEFAULT '{}',
    "circuit_state" "CircuitState" NOT NULL DEFAULT 'CLOSED',
    "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
    "paused_until" TIMESTAMPTZ(3),
    "last_error" TEXT,
    "last_error_at" TIMESTAMPTZ(3),
    "quality_rating" TEXT,
    "health_checked_at" TIMESTAMPTZ(3),
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "channel_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "message_templates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "purpose" "ContactPurpose" NOT NULL,
    "default_channels" "MessageChannel"[] DEFAULT ARRAY[]::"MessageChannel"[],
    "allow_fallback" BOOLEAN NOT NULL DEFAULT true,
    "is_starter" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "template_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "channel" "MessageChannel" NOT NULL,
    "locale" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "TemplateApprovalStatus" NOT NULL DEFAULT 'DRAFT',
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "variables" JSONB NOT NULL DEFAULT '[]',
    "wa_category" "WhatsappCategory",
    "wa_template_name" TEXT,
    "wa_template_id" TEXT,
    "dlt_template_id" TEXT,
    "dlt_header" TEXT,
    "dlt_content_type" "DltContentType",
    "dlt_text" TEXT,
    "rejection_reason" TEXT,
    "submitted_at" TIMESTAMPTZ(3),
    "approved_at" TIMESTAMPTZ(3),
    "approved_by_user_id" UUID,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "template_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "contact_id" UUID NOT NULL,
    "channel" "MessageChannel" NOT NULL,
    "connection_id" UUID,
    "address" TEXT NOT NULL,
    "assigned_user_id" UUID,
    "status" "ConversationStatus" NOT NULL DEFAULT 'OPEN',
    "unread_count" INTEGER NOT NULL DEFAULT 0,
    "last_message_at" TIMESTAMPTZ(3),
    "last_inbound_at" TIMESTAMPTZ(3),
    "last_preview" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversation_notes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "author_user_id" UUID,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conversation_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID,
    "direction" "MessageDirection" NOT NULL DEFAULT 'OUTBOUND',
    "recipient_type" "MessageRecipientType" NOT NULL,
    "contact_id" UUID,
    "user_id" UUID,
    "purpose" "MessagePurpose" NOT NULL,
    "priority" "MessagePriority" NOT NULL DEFAULT 'NORMAL',
    "template_key" TEXT,
    "template_version_id" UUID,
    "requested_channels" "MessageChannel"[] DEFAULT ARRAY[]::"MessageChannel"[],
    "channel" "MessageChannel",
    "locale" TEXT,
    "language_fallback_from" TEXT,
    "status" "MessageStatus" NOT NULL,
    "reasons" JSONB NOT NULL DEFAULT '[]',
    "idempotency_key" TEXT NOT NULL,
    "dedupe_key" TEXT,
    "scheduled_for" TIMESTAMPTZ(3),
    "next_attempt_at" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "variables" JSONB NOT NULL DEFAULT '{}',
    "has_secret" BOOLEAN NOT NULL DEFAULT false,
    "to_address" TEXT,
    "subject" TEXT,
    "body_text" TEXT,
    "body_html" TEXT,
    "content_deleted_at" TIMESTAMPTZ(3),
    "connection_id" UUID,
    "provider" "ConnectionProvider",
    "provider_message_id" TEXT,
    "conversation_id" UUID,
    "wa_category" "WhatsappCategory",
    "cost_estimate_minor" BIGINT NOT NULL DEFAULT 0,
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "deal_id" UUID,
    "booking_id" UUID,
    "site_visit_id" UUID,
    "enquiry_id" UUID,
    "document_ref" TEXT,
    "media_key" TEXT,
    "media_type" TEXT,
    "created_by_user_id" UUID,
    "queued_at" TIMESTAMPTZ(3),
    "sent_at" TIMESTAMPTZ(3),
    "delivered_at" TIMESTAMPTZ(3),
    "read_at" TIMESTAMPTZ(3),
    "failed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "message_status_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID,
    "message_id" UUID NOT NULL,
    "status" "MessageStatus" NOT NULL,
    "detail" TEXT,
    "source" TEXT NOT NULL,
    "applied" BOOLEAN NOT NULL DEFAULT true,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_status_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "provider" "ConnectionProvider" NOT NULL,
    "body_hash" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "WebhookEventStatus" NOT NULL DEFAULT 'RECEIVED',
    "error" TEXT,
    "processed_at" TIMESTAMPTZ(3),
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fake_provider_messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "channel" "MessageChannel" NOT NULL,
    "to_address" TEXT NOT NULL,
    "provider_message_id" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fake_provider_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "in_app_notifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" "NotificationKind" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "link" TEXT,
    "in_app" BOOLEAN NOT NULL DEFAULT true,
    "digest_pending" BOOLEAN NOT NULL DEFAULT false,
    "read_at" TIMESTAMPTZ(3),
    "dedupe_key" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "in_app_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preferences" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" "NotificationKind" NOT NULL,
    "delivery" "NotificationDelivery" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_digest_settings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "digest_minute" INTEGER NOT NULL DEFAULT 1080,
    "last_sent_on" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_digest_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "organization_data_keys_organization_id_idx" ON "organization_data_keys"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "organization_data_keys_organization_id_version_key" ON "organization_data_keys"("organization_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "messaging_settings_organization_id_key" ON "messaging_settings"("organization_id");

-- CreateIndex
CREATE INDEX "messaging_settings_organization_id_idx" ON "messaging_settings"("organization_id");

-- CreateIndex
CREATE INDEX "channel_connections_organization_id_idx" ON "channel_connections"("organization_id");

-- CreateIndex
CREATE INDEX "message_templates_organization_id_idx" ON "message_templates"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "message_templates_organization_id_key_key" ON "message_templates"("organization_id", "key");

-- CreateIndex
CREATE INDEX "template_versions_organization_id_idx" ON "template_versions"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "template_versions_template_id_channel_locale_version_key" ON "template_versions"("template_id", "channel", "locale", "version");

-- CreateIndex
CREATE INDEX "conversations_organization_id_idx" ON "conversations"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "conversations_organization_id_contact_id_channel_key" ON "conversations"("organization_id", "contact_id", "channel");

-- CreateIndex
CREATE INDEX "conversation_notes_organization_id_idx" ON "conversation_notes"("organization_id");

-- CreateIndex
CREATE INDEX "conversation_notes_conversation_id_idx" ON "conversation_notes"("conversation_id");

-- CreateIndex
CREATE INDEX "messages_organization_id_idx" ON "messages"("organization_id");

-- CreateIndex
CREATE INDEX "messages_contact_id_created_at_idx" ON "messages"("contact_id", "created_at");

-- CreateIndex
CREATE INDEX "messages_conversation_id_created_at_idx" ON "messages"("conversation_id", "created_at");

-- CreateIndex
CREATE INDEX "messages_status_scheduled_for_idx" ON "messages"("status", "scheduled_for");

-- CreateIndex
CREATE INDEX "messages_provider_message_id_idx" ON "messages"("provider_message_id");

-- CreateIndex
CREATE INDEX "message_status_events_organization_id_idx" ON "message_status_events"("organization_id");

-- CreateIndex
CREATE INDEX "message_status_events_message_id_occurred_at_idx" ON "message_status_events"("message_id", "occurred_at");

-- CreateIndex
CREATE INDEX "webhook_events_organization_id_idx" ON "webhook_events"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_events_connection_id_body_hash_key" ON "webhook_events"("connection_id", "body_hash");

-- CreateIndex
CREATE INDEX "fake_provider_messages_organization_id_idx" ON "fake_provider_messages"("organization_id");

-- CreateIndex
CREATE INDEX "in_app_notifications_organization_id_idx" ON "in_app_notifications"("organization_id");

-- CreateIndex
CREATE INDEX "in_app_notifications_user_id_created_at_idx" ON "in_app_notifications"("user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "in_app_notifications_organization_id_user_id_dedupe_key_key" ON "in_app_notifications"("organization_id", "user_id", "dedupe_key");

-- CreateIndex
CREATE INDEX "notification_preferences_organization_id_idx" ON "notification_preferences"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_preferences_organization_id_user_id_kind_key" ON "notification_preferences"("organization_id", "user_id", "kind");

-- CreateIndex
CREATE INDEX "notification_digest_settings_organization_id_idx" ON "notification_digest_settings"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_digest_settings_organization_id_user_id_key" ON "notification_digest_settings"("organization_id", "user_id");

-- AddForeignKey
ALTER TABLE "template_versions" ADD CONSTRAINT "template_versions_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "message_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_status_events" ADD CONSTRAINT "message_status_events_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Hand-written: checks, Row-Level Security, grants, triggers and narrow functions.
-- ---------------------------------------------------------------------------

-- One active connection per company and channel; one message per idempotency key.
CREATE UNIQUE INDEX channel_connections_one_active ON channel_connections (organization_id, channel)
  WHERE status <> 'DISCONNECTED';
CREATE UNIQUE INDEX messages_idempotency ON messages
  (coalesce(organization_id, '00000000-0000-0000-0000-000000000000'::uuid), idempotency_key);
CREATE UNIQUE INDEX messages_inbound_once ON messages (connection_id, provider_message_id)
  WHERE direction = 'INBOUND';
CREATE INDEX messages_dedupe ON messages (organization_id, dedupe_key, created_at) WHERE dedupe_key IS NOT NULL;
ALTER TABLE messaging_settings ADD CONSTRAINT messaging_settings_retention CHECK (retention_days BETWEEN 1 AND 3650);
ALTER TABLE messages ADD CONSTRAINT messages_cost_check CHECK (cost_estimate_minor >= 0);
ALTER TABLE messages ADD CONSTRAINT messages_recipient_check CHECK (
  (recipient_type = 'CONTACT' AND contact_id IS NOT NULL AND organization_id IS NOT NULL)
  OR (recipient_type = 'USER' AND user_id IS NOT NULL)
  OR (recipient_type = 'EMAIL_ADDRESS' AND purpose = 'ACCOUNT'));
-- ACCOUNT messages (sign-in, security) are never marketing and never go to customers.
ALTER TABLE messages ADD CONSTRAINT messages_account_not_contact CHECK (purpose <> 'ACCOUNT' OR recipient_type <> 'CONTACT');
-- Mixed tables: every row belongs to a company OR to one person (never neither).
ALTER TABLE messages ADD CONSTRAINT messages_owner_present
  CHECK (organization_id IS NOT NULL OR user_id IS NOT NULL);
-- A personal status row belongs to the person of its message (message_id is required).
ALTER TABLE message_status_events ADD CONSTRAINT message_status_events_owner_present
  CHECK (organization_id IS NOT NULL OR message_id IS NOT NULL);
ALTER TABLE notification_digest_settings ADD CONSTRAINT digest_minute_check CHECK (digest_minute BETWEEN 0 AND 1439);

-- Company-only tables.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['organization_data_keys', 'messaging_settings', 'channel_connections',
                           'message_templates', 'template_versions', 'webhook_events']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I TO eigen_app
      USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()))
      WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()))$p$, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO eigen_app', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t || '_updated_at', t);
  END LOOP;
END $$;

-- Conversations follow record visibility: you see a conversation only if you can see its contact.
ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON conversations TO eigen_app
  USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
         AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = conversations.contact_id))
  WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
         AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = conversations.contact_id));
GRANT SELECT, INSERT, UPDATE ON conversations TO eigen_app;
CREATE TRIGGER conversations_updated_at BEFORE UPDATE ON conversations FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE conversation_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversation_notes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON conversation_notes TO eigen_app
  USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
         AND EXISTS (SELECT 1 FROM conversations v WHERE v.id = conversation_notes.conversation_id))
  WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
         AND EXISTS (SELECT 1 FROM conversations v WHERE v.id = conversation_notes.conversation_id));
GRANT SELECT, INSERT ON conversation_notes TO eigen_app;
CREATE TRIGGER conversation_notes_updated_at BEFORE UPDATE ON conversation_notes FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Messages: company messages follow the contact's visibility; messages to a team member are
-- seen by that person and by people who see the whole company. Account emails to a person
-- outside any company belong to that person only.
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON messages TO eigen_app
  USING (organization_id IS NOT NULL AND organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
         AND ((contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = messages.contact_id))
              OR (contact_id IS NULL AND ((SELECT app_crm_scope()) = 'ALL' OR user_id = app_current_user_id()))))
  WITH CHECK (organization_id IS NOT NULL AND organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
         AND ((contact_id IS NOT NULL AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = messages.contact_id))
              OR (contact_id IS NULL AND ((SELECT app_crm_scope()) = 'ALL' OR user_id = app_current_user_id()))));
CREATE POLICY personal ON messages TO eigen_app
  USING (organization_id IS NULL AND app_current_org_id() IS NULL AND user_id = app_current_user_id())
  WITH CHECK (organization_id IS NULL AND app_current_org_id() IS NULL AND user_id = app_current_user_id());
GRANT SELECT, INSERT, UPDATE ON messages TO eigen_app;
CREATE TRIGGER messages_updated_at BEFORE UPDATE ON messages FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE message_status_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE message_status_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON message_status_events TO eigen_app
  USING (organization_id IS NOT NULL AND organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
         AND EXISTS (SELECT 1 FROM messages m WHERE m.id = message_status_events.message_id))
  WITH CHECK (organization_id IS NOT NULL AND organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
         AND EXISTS (SELECT 1 FROM messages m WHERE m.id = message_status_events.message_id));
CREATE POLICY personal ON message_status_events TO eigen_app
  USING (organization_id IS NULL AND app_current_org_id() IS NULL
         AND EXISTS (SELECT 1 FROM messages m WHERE m.id = message_status_events.message_id))
  WITH CHECK (organization_id IS NULL AND app_current_org_id() IS NULL
         AND EXISTS (SELECT 1 FROM messages m WHERE m.id = message_status_events.message_id));
GRANT SELECT, INSERT ON message_status_events TO eigen_app;   -- append-only
CREATE TRIGGER message_status_events_updated_at BEFORE UPDATE ON message_status_events FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE fake_provider_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE fake_provider_messages FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON fake_provider_messages TO eigen_app
  USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()))
  WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()));
GRANT SELECT, INSERT ON fake_provider_messages TO eigen_app;
CREATE TRIGGER fake_provider_messages_updated_at BEFORE UPDATE ON fake_provider_messages FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- A person's own notifications and settings inside a company (the worker may write them).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['in_app_notifications', 'notification_preferences', 'notification_digest_settings']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I TO eigen_app
      USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
             AND (user_id = app_current_user_id() OR app_current_actor() = 'system'))
      WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok())
             AND (user_id = app_current_user_id() OR app_current_actor() = 'system'))$p$, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO eigen_app', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t || '_updated_at', t);
  END LOOP;
END $$;

-- New in-app notification: tell listening API processes (ids only, never content).
CREATE FUNCTION notify_in_app_inserted() RETURNS trigger
  LANGUAGE plpgsql AS $$
  BEGIN
    IF NEW.in_app THEN
      PERFORM pg_notify('in_app_notifications', NEW.organization_id::text || ':' || NEW.user_id::text);
    END IF;
    RETURN NEW;
  END $$;
CREATE TRIGGER in_app_notifications_notify AFTER INSERT ON in_app_notifications
  FOR EACH ROW EXECUTE FUNCTION notify_in_app_inserted();

-- ---------------------------------------------------------------------------
-- Narrow cross-company functions (ids only) for the worker and webhooks.
-- ---------------------------------------------------------------------------

-- Messages ready to send now: scheduled time reached or retry due (company clock offset is
-- used only by the development message simulator and is always 0 in production).
CREATE FUNCTION notify_due_messages(p_limit integer)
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
     ORDER BY coalesce(m.next_attempt_at, m.scheduled_for, m.created_at)
     LIMIT p_limit
  $$;

-- Messages whose text must be deleted (retention period over); the status record stays.
CREATE FUNCTION notify_retention_due(p_limit integer)
  RETURNS TABLE (organization_id uuid, message_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT m.organization_id, m.id FROM messages m
      LEFT JOIN messaging_settings s ON s.organization_id = m.organization_id
     WHERE m.content_deleted_at IS NULL
       AND (m.body_text IS NOT NULL OR m.body_html IS NOT NULL OR m.subject IS NOT NULL)
       AND m.organization_id IS NOT NULL
       AND m.created_at < now() + make_interval(mins => coalesce(s.dev_clock_offset_minutes, 0))
                         - make_interval(days => coalesce(s.retention_days, 180))
     LIMIT p_limit
  $$;

-- Which company a webhook URL belongs to (the connection id is in the URL).
CREATE FUNCTION notify_connection_lookup(p_connection_id uuid)
  RETURNS TABLE (organization_id uuid, provider "ConnectionProvider", channel "MessageChannel", status "ConnectionStatus")
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT c.organization_id, c.provider, c.channel, c.status FROM channel_connections c
     WHERE c.id = p_connection_id
  $$;

-- Companies with connections that need periodic syncing (WhatsApp templates and number health).
CREATE FUNCTION notify_active_connections(p_provider "ConnectionProvider")
  RETURNS TABLE (organization_id uuid, connection_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT c.organization_id, c.id FROM channel_connections c
     WHERE c.provider = p_provider AND c.status = 'ACTIVE'
  $$;

-- People with notifications waiting for their daily summary.
CREATE FUNCTION notify_digest_candidates(p_limit integer)
  RETURNS TABLE (organization_id uuid, user_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT DISTINCT n.organization_id, n.user_id FROM in_app_notifications n
     WHERE n.digest_pending LIMIT p_limit
  $$;

-- Open tasks due on a day (for "task due" notifications).
CREATE FUNCTION notify_tasks_due(p_day date, p_limit integer)
  RETURNS TABLE (organization_id uuid, task_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT t.organization_id, t.id FROM crm_tasks t
     WHERE t.status = 'OPEN' AND t.due_date = p_day
     LIMIT p_limit
  $$;

REVOKE ALL ON FUNCTION notify_due_messages(integer), notify_retention_due(integer),
  notify_connection_lookup(uuid), notify_active_connections("ConnectionProvider"),
  notify_digest_candidates(integer), notify_tasks_due(date, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notify_due_messages(integer), notify_retention_due(integer),
  notify_connection_lookup(uuid), notify_active_connections("ConnectionProvider"),
  notify_digest_candidates(integer), notify_tasks_due(date, integer) TO eigen_app;

-- Key rotation (pnpm keys:rotate) walks every company: ids only.
CREATE FUNCTION keys_organization_ids()
  RETURNS TABLE (organization_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$ SELECT o.id FROM organizations o ORDER BY o.created_at $$;
REVOKE ALL ON FUNCTION keys_organization_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION keys_organization_ids() TO eigen_app;
