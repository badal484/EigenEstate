-- Document intelligence (Prompt 8): tables generated with prisma migrate diff, then the
-- hand-written part (row-level security, record scope, advisor guards, grants, functions).

CREATE TYPE "DocumentType" AS ENUM ('BOOKING_FORM', 'ALLOTMENT_LETTER', 'AGREEMENT_FOR_SALE', 'ADDENDUM', 'DEMAND_LETTER', 'PAYMENT_RECEIPT', 'LOAN_SANCTION_LETTER', 'TDS_CHALLAN', 'TDS_CERTIFICATE', 'SALE_DEED', 'RERA_CERTIFICATE', 'OCCUPANCY_CERTIFICATE', 'COMPLETION_CERTIFICATE', 'ENCUMBRANCE_CERTIFICATE', 'TITLE_DEED', 'KHATA_OR_PROPERTY_CARD', 'PROPERTY_TAX_RECEIPT', 'RENT_AGREEMENT', 'CHANNEL_PARTNER_AGREEMENT', 'BROKERAGE_MANDATE', 'BROCHURE_OR_PRICE_SHEET', 'ID_DOCUMENT', 'OTHER');

CREATE TYPE "DocumentStatus" AS ENUM ('PENDING_SCAN', 'INFECTED', 'NEEDS_PASSWORD', 'PROCESSING', 'NEEDS_BETTER_COPY', 'HELD', 'WAITING_ALLOWANCE', 'FAILED', 'READY', 'DUPLICATE');

CREATE TYPE "DocumentSource" AS ENUM ('UPLOAD', 'WHATSAPP', 'EMAIL', 'WIDGET', 'SEED');

CREATE TYPE "DocumentSensitivity" AS ENUM ('NORMAL', 'PERSONAL', 'IDENTITY');

CREATE TYPE "DocumentReadMethod" AS ENUM ('TEXT_LAYER', 'SARVAM', 'FAKE');

CREATE TYPE "ExtractedFieldStatus" AS ENUM ('PROPOSED', 'CONFIRMED', 'EDITED', 'REJECTED');

CREATE TYPE "DeadlineKind" AS ENUM ('INSTALMENT', 'TDS_DEPOSIT', 'TDS_CERTIFICATE', 'REGISTRATION', 'POSSESSION', 'LOAN_SANCTION_EXPIRY', 'RENT_LOCK_IN_END', 'RENT_NOTICE', 'RENT_RENEWAL', 'OTHER');

CREATE TYPE "DeadlineSource" AS ENUM ('DOCUMENT_FIELD', 'LEGAL_RULE', 'PAYMENT_SCHEDULE', 'MANUAL');

CREATE TYPE "DeadlineAudience" AS ENUM ('INTERNAL', 'BUYER');

CREATE TYPE "DeadlineStatus" AS ENUM ('UPCOMING', 'DUE_SOON', 'OVERDUE', 'DONE', 'CANCELLED', 'WAIVED');

CREATE TYPE "BrokerageStatus" AS ENUM ('NOT_YET_DUE', 'INVOICEABLE', 'INVOICED', 'PAID', 'PART_PAID', 'DISPUTED', 'CANCELLED');

ALTER TYPE "BookingStatus" ADD VALUE 'REGISTERED';

ALTER TABLE "bookings" ADD COLUMN     "possession_on" DATE,
ADD COLUMN     "registered_on" DATE,
ADD COLUMN     "registration_number" TEXT;

CREATE TABLE "documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "type" "DocumentType" NOT NULL DEFAULT 'OTHER',
    "type_confidence" INTEGER NOT NULL DEFAULT 0,
    "status" "DocumentStatus" NOT NULL DEFAULT 'PENDING_SCAN',
    "stage" TEXT NOT NULL DEFAULT 'RECEIVED',
    "pages_done" INTEGER NOT NULL DEFAULT 0,
    "source" "DocumentSource" NOT NULL,
    "file_name" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "original_key" TEXT,
    "masked_key" TEXT,
    "page_count" INTEGER NOT NULL DEFAULT 0,
    "languages" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sensitivity" "DocumentSensitivity" NOT NULL DEFAULT 'NORMAL',
    "flags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "failure_reason" TEXT,
    "contact_id" UUID,
    "deal_id" UUID,
    "booking_id" UUID,
    "unit_id" UUID,
    "project_id" UUID,
    "listing_id" UUID,
    "channel_partner_firm_id" UUID,
    "link_suggestions" JSONB NOT NULL DEFAULT '[]',
    "linked_at" TIMESTAMPTZ(3),
    "parent_id" UUID,
    "duplicate_of_id" UUID,
    "uploaded_by_user_id" UUID,
    "source_ref" TEXT,
    "retention_until" DATE,
    "cost_minor" BIGINT NOT NULL DEFAULT 0,
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "document_pages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "page_number" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "text_standard" TEXT NOT NULL,
    "markdown" TEXT NOT NULL,
    "method" "DocumentReadMethod" NOT NULL,
    "quality" INTEGER NOT NULL DEFAULT 100,
    "language" TEXT NOT NULL,
    "masked_boxes" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_pages_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "extraction_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "schema_version" TEXT NOT NULL,
    "prompt_version" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,
    "cost_minor" BIGINT NOT NULL DEFAULT 0,
    "dropped" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "extraction_runs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "extracted_fields" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "run_id" UUID,
    "key" TEXT NOT NULL,
    "value_type" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "display_value" TEXT NOT NULL,
    "quote" TEXT NOT NULL,
    "page" INTEGER NOT NULL,
    "confidence" INTEGER NOT NULL,
    "status" "ExtractedFieldStatus" NOT NULL DEFAULT 'PROPOSED',
    "flags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "supersedes_id" UUID,
    "note" TEXT,
    "reviewed_by_user_id" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "extracted_fields_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "document_activities" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "detail" JSONB NOT NULL DEFAULT '{}',
    "actor_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_activities_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "document_chunks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "page" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "embedding" extensions.vector(1024),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_chunks_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "document_settings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "monthly_page_allowance" INTEGER NOT NULL DEFAULT 2000,
    "deal_retention_years" INTEGER NOT NULL DEFAULT 8,
    "id_retention_days" INTEGER NOT NULL DEFAULT 90,
    "keep_originals" BOOLEAN NOT NULL DEFAULT false,
    "keep_originals_reason" TEXT,
    "buyer_shareable_types" "DocumentType"[] DEFAULT ARRAY['AGREEMENT_FOR_SALE', 'ALLOTMENT_LETTER', 'DEMAND_LETTER', 'PAYMENT_RECEIPT']::"DocumentType"[],
    "buyer_reminders" BOOLEAN NOT NULL DEFAULT false,
    "reminder_days" INTEGER[] DEFAULT ARRAY[7, 3, 1, 0]::INTEGER[],
    "escalate_after_days" INTEGER NOT NULL DEFAULT 2,
    "muted_kinds" "DeadlineKind"[] DEFAULT ARRAY[]::"DeadlineKind"[],
    "require_registered_agreement" BOOLEAN NOT NULL DEFAULT false,
    "page_warning_sent_for" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_settings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "deadlines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "kind" "DeadlineKind" NOT NULL,
    "title" JSONB NOT NULL,
    "due_date" DATE,
    "waiting_for" JSONB,
    "source" "DeadlineSource" NOT NULL,
    "rule_code" TEXT,
    "rule_version" INTEGER,
    "rule_inputs" JSONB,
    "source_key" TEXT NOT NULL,
    "deal_id" UUID,
    "booking_id" UUID,
    "contact_id" UUID,
    "document_id" UUID,
    "field_id" UUID,
    "schedule_index" INTEGER,
    "amount_minor" BIGINT,
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "clause_quote" TEXT,
    "owner_user_id" UUID,
    "audience" "DeadlineAudience" NOT NULL DEFAULT 'INTERNAL',
    "status" "DeadlineStatus" NOT NULL DEFAULT 'UPCOMING',
    "completed_at" TIMESTAMPTZ(3),
    "completed_by_user_id" UUID,
    "completion_proof" JSONB,
    "escalated_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "deadlines_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "legal_rules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "name" JSONB NOT NULL,
    "explanation" JSONB NOT NULL,
    "law" TEXT NOT NULL,
    "section" TEXT NOT NULL,
    "names" JSONB NOT NULL DEFAULT '[]',
    "states" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "parameters" JSONB NOT NULL DEFAULT '{}',
    "source_url" TEXT NOT NULL,
    "reviewed_by_lawyer" BOOLEAN NOT NULL DEFAULT false,
    "reviewed_at" TIMESTAMPTZ(3),
    "changed_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legal_rules_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "brokerage_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "deal_id" UUID NOT NULL,
    "channel_partner_firm_id" UUID,
    "terms_source" TEXT NOT NULL,
    "terms_document_id" UUID,
    "terms" JSONB NOT NULL,
    "terms_note" TEXT,
    "expected_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "calculation" JSONB NOT NULL,
    "status" "BrokerageStatus" NOT NULL DEFAULT 'NOT_YET_DUE',
    "invoice_reference" TEXT,
    "invoiced_on" DATE,
    "received_minor" BIGINT NOT NULL DEFAULT 0,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "brokerage_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "document_checklists" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "deal_id" UUID NOT NULL,
    "booking_id" UUID,
    "kind" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_checklists_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "document_checks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "deal_id" UUID,
    "document_id" UUID,
    "details" JSONB NOT NULL DEFAULT '{}',
    "dedupe_key" TEXT NOT NULL,
    "resolved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_checks_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "documents_organization_id_idx" ON "documents"("organization_id");

CREATE INDEX "documents_organization_id_sha256_idx" ON "documents"("organization_id", "sha256");

CREATE INDEX "documents_deal_id_idx" ON "documents"("deal_id");

CREATE INDEX "documents_contact_id_idx" ON "documents"("contact_id");

CREATE INDEX "document_pages_organization_id_idx" ON "document_pages"("organization_id");

CREATE UNIQUE INDEX "document_pages_document_id_page_number_key" ON "document_pages"("document_id", "page_number");

CREATE INDEX "extraction_runs_organization_id_idx" ON "extraction_runs"("organization_id");

CREATE INDEX "extraction_runs_document_id_idx" ON "extraction_runs"("document_id");

CREATE INDEX "extracted_fields_organization_id_idx" ON "extracted_fields"("organization_id");

CREATE INDEX "extracted_fields_document_id_idx" ON "extracted_fields"("document_id");

CREATE INDEX "document_activities_organization_id_idx" ON "document_activities"("organization_id");

CREATE INDEX "document_activities_document_id_created_at_idx" ON "document_activities"("document_id", "created_at");

CREATE INDEX "document_chunks_organization_id_idx" ON "document_chunks"("organization_id");

CREATE INDEX "document_chunks_document_id_idx" ON "document_chunks"("document_id");

CREATE UNIQUE INDEX "document_settings_organization_id_key" ON "document_settings"("organization_id");

CREATE INDEX "deadlines_organization_id_idx" ON "deadlines"("organization_id");

CREATE INDEX "deadlines_deal_id_idx" ON "deadlines"("deal_id");

CREATE INDEX "deadlines_booking_id_idx" ON "deadlines"("booking_id");

CREATE INDEX "deadlines_organization_id_status_due_date_idx" ON "deadlines"("organization_id", "status", "due_date");

CREATE UNIQUE INDEX "deadlines_organization_id_source_key_key" ON "deadlines"("organization_id", "source_key");

CREATE UNIQUE INDEX "legal_rules_code_version_key" ON "legal_rules"("code", "version");

CREATE INDEX "brokerage_items_organization_id_idx" ON "brokerage_items"("organization_id");

CREATE UNIQUE INDEX "brokerage_items_deal_id_key" ON "brokerage_items"("deal_id");

CREATE INDEX "document_checklists_organization_id_idx" ON "document_checklists"("organization_id");

CREATE UNIQUE INDEX "document_checklists_deal_id_kind_key" ON "document_checklists"("deal_id", "kind");

CREATE INDEX "document_checks_organization_id_idx" ON "document_checks"("organization_id");

CREATE UNIQUE INDEX "document_checks_organization_id_dedupe_key_key" ON "document_checks"("organization_id", "dedupe_key");

ALTER TABLE "document_pages" ADD CONSTRAINT "document_pages_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "extracted_fields" ADD CONSTRAINT "extracted_fields_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ===========================================================================
-- Hand-written part
-- ===========================================================================

-- Every company table belongs to its company (cascade when the company is deleted).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['documents', 'document_pages', 'extraction_runs', 'extracted_fields',
                           'document_activities', 'document_chunks', 'document_settings', 'deadlines',
                           'brokerage_items', 'document_checklists', 'document_checks']
  LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE',
                   t, t || '_organization_id_fkey');
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t || '_updated_at', t);
    EXECUTE format('CREATE POLICY owner_read ON %I FOR SELECT TO CURRENT_USER USING (true)', t);
  END LOOP;
END $$;

-- Children of a document live and die with it.
ALTER TABLE extraction_runs ADD FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE;
ALTER TABLE document_activities ADD FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE;
ALTER TABLE document_chunks ADD FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE;
ALTER TABLE documents ADD FOREIGN KEY (parent_id) REFERENCES documents(id) ON DELETE SET NULL;
ALTER TABLE documents ADD FOREIGN KEY (duplicate_of_id) REFERENCES documents(id) ON DELETE SET NULL;
ALTER TABLE documents ADD FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE SET NULL;
ALTER TABLE documents ADD FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE SET NULL;
ALTER TABLE documents ADD FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE SET NULL;
ALTER TABLE deadlines ADD FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE CASCADE;
ALTER TABLE deadlines ADD FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE;
ALTER TABLE deadlines ADD FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE SET NULL;
ALTER TABLE brokerage_items ADD FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE CASCADE;
ALTER TABLE document_checklists ADD FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE CASCADE;
ALTER TABLE document_checks ADD FOREIGN KEY (deal_id) REFERENCES deals(id) ON DELETE CASCADE;
ALTER TABLE document_checks ADD FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE;

-- Facts the database itself guarantees.
ALTER TABLE documents ADD CONSTRAINT documents_sha256_check CHECK (sha256 ~ '^[0-9a-f]{64}$');
ALTER TABLE documents ADD CONSTRAINT documents_size_check CHECK (size_bytes > 0 AND size_bytes <= 52428800);
ALTER TABLE documents ADD CONSTRAINT documents_money_check CHECK (cost_minor >= 0 AND currency = 'INR');
ALTER TABLE extracted_fields ADD CONSTRAINT extracted_fields_quote_check CHECK (length(quote) > 0 AND page >= 1);
ALTER TABLE extracted_fields ADD CONSTRAINT extracted_fields_confidence_check CHECK (confidence BETWEEN 0 AND 100);
ALTER TABLE deadlines ADD CONSTRAINT deadlines_due_check CHECK (due_date IS NOT NULL OR waiting_for IS NOT NULL);
ALTER TABLE deadlines ADD CONSTRAINT deadlines_money_check CHECK (amount_minor IS NULL OR amount_minor >= 0);
-- A deadline from a document field needs that field (and only a confirmed field may make one,
-- which the code checks; the trigger below double-checks it in the database).
ALTER TABLE deadlines ADD CONSTRAINT deadlines_field_check CHECK (source <> 'DOCUMENT_FIELD' OR field_id IS NOT NULL);
ALTER TABLE brokerage_items ADD CONSTRAINT brokerage_money_check
  CHECK (expected_minor >= 0 AND received_minor >= 0 AND currency = 'INR');
ALTER TABLE brokerage_items ADD CONSTRAINT brokerage_terms_check
  CHECK (terms_source IN ('FIELDS', 'MANUAL') AND (terms_source <> 'MANUAL' OR length(coalesce(terms_note, '')) >= 3));
ALTER TABLE document_settings ADD CONSTRAINT document_settings_limits_check
  CHECK (monthly_page_allowance BETWEEN 0 AND 1000000 AND deal_retention_years BETWEEN 1 AND 30
     AND id_retention_days BETWEEN 1 AND 3650 AND escalate_after_days BETWEEN 1 AND 30
     AND (NOT keep_originals OR length(coalesce(keep_originals_reason, '')) >= 10));

-- Nothing becomes a deadline from a document until a person has confirmed the field.
CREATE FUNCTION deadlines_field_confirmed() RETURNS trigger
  LANGUAGE plpgsql AS $$
  BEGIN
    IF NEW.source = 'DOCUMENT_FIELD' AND NOT EXISTS (
         SELECT 1 FROM extracted_fields f
          WHERE f.id = NEW.field_id AND f.status IN ('CONFIRMED', 'EDITED')) THEN
      RAISE EXCEPTION 'deadline needs a confirmed field' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END $$;
CREATE TRIGGER deadlines_field_confirmed BEFORE INSERT OR UPDATE OF field_id, source ON deadlines
  FOR EACH ROW EXECUTE FUNCTION deadlines_field_confirmed();

-- ---------------------------------------------------------------------------
-- Who sees what. A document follows its deal; without a deal, its contact; without either
-- (Unassigned inbox), the person who uploaded it and people who see every record.
-- ---------------------------------------------------------------------------
CREATE POLICY tenant_isolation ON documents TO eigen_app
  USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()) AND (
      (deal_id IS NOT NULL AND EXISTS (SELECT 1 FROM deals d WHERE d.id = documents.deal_id))
      OR (deal_id IS NULL AND contact_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = documents.contact_id))
      OR (deal_id IS NULL AND contact_id IS NULL
          AND ((SELECT app_crm_scope()) = 'ALL' OR uploaded_by_user_id = app_current_user_id()))))
  WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()) AND (
      (deal_id IS NOT NULL AND EXISTS (SELECT 1 FROM deals d WHERE d.id = documents.deal_id))
      OR (deal_id IS NULL AND contact_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = documents.contact_id))
      OR (deal_id IS NULL AND contact_id IS NULL
          AND ((SELECT app_crm_scope()) = 'ALL' OR uploaded_by_user_id = app_current_user_id()))));
GRANT SELECT, INSERT, UPDATE, DELETE ON documents TO eigen_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['document_pages', 'extraction_runs', 'extracted_fields',
                           'document_activities', 'document_chunks']
  LOOP
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO eigen_app USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()) AND EXISTS (SELECT 1 FROM documents d WHERE d.id = %I.document_id)) WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()) AND EXISTS (SELECT 1 FROM documents d WHERE d.id = %I.document_id))', t, t, t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON document_pages, extracted_fields, document_chunks TO eigen_app;
GRANT SELECT, INSERT ON extraction_runs, document_activities TO eigen_app;
GRANT DELETE ON extraction_runs, document_activities TO eigen_app;

CREATE POLICY tenant_isolation ON document_settings TO eigen_app
  USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()))
  WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()));
GRANT SELECT, INSERT, UPDATE ON document_settings TO eigen_app;

-- Deadlines: like documents (deal, then contact, then company-wide for everyone-scope or owner).
CREATE POLICY tenant_isolation ON deadlines TO eigen_app
  USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()) AND (
      (deal_id IS NOT NULL AND EXISTS (SELECT 1 FROM deals d WHERE d.id = deadlines.deal_id))
      OR (deal_id IS NULL AND contact_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = deadlines.contact_id))
      OR (deal_id IS NULL AND contact_id IS NULL
          AND ((SELECT app_crm_scope()) = 'ALL' OR owner_user_id = app_current_user_id()))))
  WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()) AND (
      (deal_id IS NOT NULL AND EXISTS (SELECT 1 FROM deals d WHERE d.id = deadlines.deal_id))
      OR (deal_id IS NULL AND contact_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = deadlines.contact_id))
      OR (deal_id IS NULL AND contact_id IS NULL
          AND ((SELECT app_crm_scope()) = 'ALL' OR owner_user_id = app_current_user_id()))));
GRANT SELECT, INSERT, UPDATE ON deadlines TO eigen_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['brokerage_items', 'document_checklists']
  LOOP
    EXECUTE format('CREATE POLICY tenant_isolation ON %I TO eigen_app USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()) AND EXISTS (SELECT 1 FROM deals d WHERE d.id = %I.deal_id)) WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()) AND EXISTS (SELECT 1 FROM deals d WHERE d.id = %I.deal_id))', t, t, t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON brokerage_items, document_checklists TO eigen_app;

CREATE POLICY tenant_isolation ON document_checks TO eigen_app
  USING (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()) AND (
      (deal_id IS NOT NULL AND EXISTS (SELECT 1 FROM deals d WHERE d.id = document_checks.deal_id))
      OR (deal_id IS NULL AND document_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM documents x WHERE x.id = document_checks.document_id))
      OR (deal_id IS NULL AND document_id IS NULL AND (SELECT app_crm_scope()) = 'ALL')))
  WITH CHECK (organization_id = app_current_org_id() AND (SELECT app_org_access_ok()));
GRANT SELECT, INSERT, UPDATE ON document_checks TO eigen_app;

-- ---------------------------------------------------------------------------
-- The AI advisor: a verified buyer may ask about shareable documents of their own deals and
-- see their own buyer deadlines. It never writes here and never sees identity documents.
-- ---------------------------------------------------------------------------
CREATE FUNCTION app_doc_type_shareable(p_type "DocumentType") RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT COALESCE(
      (SELECT p_type = ANY (s.buyer_shareable_types) FROM document_settings s
        WHERE s.organization_id = app_current_org_id()),
      p_type IN ('AGREEMENT_FOR_SALE', 'ALLOTMENT_LETTER', 'DEMAND_LETTER', 'PAYMENT_RECEIPT'))
  $$;
REVOKE ALL ON FUNCTION app_doc_type_shareable("DocumentType") FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_doc_type_shareable("DocumentType") TO eigen_app;

CREATE POLICY advisor_guard_buyer ON documents AS RESTRICTIVE TO eigen_app
  USING (NOT app_is_advisor() OR (status = 'READY' AND sensitivity <> 'IDENTITY'
         AND deal_id = ANY (app_advisor_deal_ids()) AND app_doc_type_shareable(type)))
  WITH CHECK (NOT app_is_advisor());
CREATE POLICY advisor_guard_buyer ON document_chunks AS RESTRICTIVE TO eigen_app
  USING (NOT app_is_advisor() OR EXISTS (SELECT 1 FROM documents d WHERE d.id = document_chunks.document_id))
  WITH CHECK (NOT app_is_advisor());
CREATE POLICY advisor_guard_buyer ON extracted_fields AS RESTRICTIVE TO eigen_app
  USING (NOT app_is_advisor() OR (status IN ('CONFIRMED', 'EDITED')
         AND EXISTS (SELECT 1 FROM documents d WHERE d.id = extracted_fields.document_id)))
  WITH CHECK (NOT app_is_advisor());
CREATE POLICY advisor_guard_buyer ON deadlines AS RESTRICTIVE TO eigen_app
  USING (NOT app_is_advisor() OR (audience = 'BUYER' AND deal_id = ANY (app_advisor_deal_ids())))
  WITH CHECK (NOT app_is_advisor());
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['document_pages', 'extraction_runs', 'document_activities', 'document_settings',
                           'brokerage_items', 'document_checklists', 'document_checks']
  LOOP
    EXECUTE format('CREATE POLICY advisor_guard ON %I AS RESTRICTIVE TO eigen_app USING (NOT app_is_advisor()) WITH CHECK (NOT app_is_advisor())', t);
  END LOOP;
END $$;

-- Search over masked chunks: vectors (cosine, HNSW) and full text ('simple' fits every script).
CREATE INDEX document_chunks_embedding_idx ON document_chunks
  USING hnsw (embedding extensions.vector_cosine_ops);
CREATE INDEX document_chunks_fts_idx ON document_chunks USING gin (to_tsvector('simple', content));

-- ---------------------------------------------------------------------------
-- Legal rules: platform data. Every company reads them; only platform staff add versions.
-- ---------------------------------------------------------------------------
ALTER TABLE legal_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE legal_rules FORCE ROW LEVEL SECURITY;
CREATE POLICY everyone_read ON legal_rules FOR SELECT TO eigen_app USING (true);
CREATE POLICY staff_insert ON legal_rules FOR INSERT TO eigen_app
  WITH CHECK (app_is_platform_admin() AND changed_by_user_id = app_current_user_id());
CREATE POLICY staff_update ON legal_rules FOR UPDATE TO eigen_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin() AND changed_by_user_id = app_current_user_id());
CREATE POLICY owner_all ON legal_rules TO CURRENT_USER USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON legal_rules TO eigen_app;
CREATE TRIGGER legal_rules_updated_at BEFORE UPDATE ON legal_rules
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- The starting rules (researched 5 December 2026; docs/legal-rules.md). All pending legal review.
INSERT INTO legal_rules (code, version, name, explanation, law, section, names, effective_from, parameters, source_url) VALUES
('RERA_S13_ADVANCE_10PCT', 1,
 '{"en": "More than 10% paid without an agreement for sale", "hi": "बिक्री अनुबंध के बिना 10% से अधिक भुगतान"}',
 '{"en": "A promoter may not take more than 10% of the cost before a written agreement for sale. When recorded payments pass 10% and no confirmed agreement exists, the team is alerted.", "hi": "लिखित बिक्री अनुबंध से पहले प्रमोटर कीमत का 10% से अधिक नहीं ले सकता। दर्ज भुगतान 10% से ऊपर हों और पुष्टि किया हुआ अनुबंध न हो, तो टीम को सूचना दी जाती है।"}',
 'Real Estate (Regulation and Development) Act, 2016', '13(1)', '[]', '2017-05-01', '{"thresholdPercent": 10}',
 'https://www.indiacode.nic.in/bitstream/123456789/19012/1/reraact.pdf'),
('RERA_S19_INSTALMENTS', 1,
 '{"en": "Instalments as per the agreement", "hi": "अनुबंध के अनुसार किस्तें"}',
 '{"en": "Each confirmed instalment becomes a deadline. When one is late, the agreement''s own interest clause is quoted. Interest is never calculated by the app.", "hi": "हर पुष्टि की गई किस्त एक समय-सीमा बनती है। देर होने पर अनुबंध की अपनी ब्याज शर्त उद्धृत की जाती है। ऐप कभी ब्याज की गणना नहीं करता।"}',
 'Real Estate (Regulation and Development) Act, 2016', '19(6)-(7)', '[]', '2017-05-01', '{}',
 'https://www.indiacode.nic.in/bitstream/123456789/19012/1/reraact.pdf'),
('RERA_S18_POSSESSION', 1,
 '{"en": "Possession date passed", "hi": "कब्ज़े की तारीख निकल गई"}',
 '{"en": "When the confirmed possession date plus the grace period has passed without possession, the deal is flagged for the team. The app does not say what remedy applies.", "hi": "पुष्टि की गई कब्ज़े की तारीख और छूट अवधि बीत जाने पर भी कब्ज़ा न मिले, तो डील पर टीम के लिए निशान लगता है। ऐप यह नहीं बताता कि कौन-सा उपाय लागू है।"}',
 'Real Estate (Regulation and Development) Act, 2016', '18', '[]', '2017-05-01', '{}',
 'https://www.indiacode.nic.in/bitstream/123456789/19012/1/reraact.pdf'),
('REGISTRATION_S23_FOUR_MONTHS', 1,
 '{"en": "Register within 4 months of execution", "hi": "निष्पादन के 4 महीने के भीतर पंजीकरण"}',
 '{"en": "A document other than a will must be presented for registration within four months of the date of execution.", "hi": "वसीयत के अलावा कोई भी दस्तावेज़ निष्पादन की तारीख से चार महीने के भीतर पंजीकरण के लिए प्रस्तुत किया जाना चाहिए।"}',
 'Registration Act, 1908', '23', '[]', '1909-01-01', '{"months": 4}',
 'https://faolex.fao.org/docs/pdf/ind213460.pdf'),
('TDS_PROPERTY_1PCT', 1,
 '{"en": "TDS on buying property of ₹50 lakh or more", "hi": "₹50 लाख या अधिक की संपत्ति खरीद पर TDS"}',
 '{"en": "The buyer deducts 1% from each payment and deposits it within 30 days from the end of the month; the TDS certificate to the seller follows 15 days after that due date.", "hi": "खरीदार हर भुगतान से 1% काटकर महीने के अंत से 30 दिन के भीतर जमा करता है; विक्रेता को TDS प्रमाणपत्र उस तारीख के 15 दिन बाद देना होता है।"}',
 'Income-tax Act, 1961 / Income-tax Act, 2025', '194-IA / 393(1) Table 3(i)',
 '[{"until": "2026-03-31", "section": "194-IA (Income-tax Act, 1961)", "depositForm": "Form 26QB", "certificateForm": "Form 16B"}, {"from": "2026-04-01", "section": "393(1), Table serial 3(i) (Income-tax Act, 2025)", "depositForm": "Form 141", "certificateForm": "Form 132"}]',
 '2013-06-01', '{"thresholdMinor": "500000000", "ratePercent": 1, "depositDaysAfterMonthEnd": 30, "certificateDaysAfterDue": 15}',
 'https://www.caclubindia.com/articles/tds-on-property-from-1st-april-2026-form-141-replaces-26qb-complete-guide-55023.asp'),
('LOAN_SANCTION_VALIDITY', 1,
 '{"en": "Loan sanction expiry", "hi": "ऋण स्वीकृति की समाप्ति"}',
 '{"en": "The confirmed validity date in the loan sanction letter becomes a deadline (a contract term, not a law).", "hi": "ऋण स्वीकृति पत्र में पुष्टि की गई वैधता तिथि एक समय-सीमा बनती है (अनुबंध की शर्त, कानून नहीं)।"}',
 'Loan sanction letter (contract)', '-', '[]', '2000-01-01', '{}',
 'https://www.indiacode.nic.in/'),
('RENT_TERMS', 1,
 '{"en": "Rent lock-in, notice and renewal", "hi": "किराया लॉक-इन, नोटिस और नवीनीकरण"}',
 '{"en": "Confirmed lock-in end, the last day to give notice and the renewal date of a rent agreement become deadlines (contract terms, not a law).", "hi": "किराया अनुबंध की पुष्टि की गई लॉक-इन समाप्ति, नोटिस देने का अंतिम दिन और नवीनीकरण तिथि समय-सीमाएँ बनती हैं (अनुबंध की शर्तें, कानून नहीं)।"}',
 'Rent agreement (contract)', '-', '[]', '2000-01-01', '{}',
 'https://www.indiacode.nic.in/');

-- Retention and allowance jobs work across companies through narrow functions (ids only).
CREATE FUNCTION documents_retention_due(p_limit integer)
  RETURNS TABLE (organization_id uuid, document_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT d.organization_id, d.id FROM documents d
     WHERE d.retention_until IS NOT NULL AND d.retention_until < (now() AT TIME ZONE 'Asia/Kolkata')::date
     ORDER BY d.retention_until LIMIT p_limit
  $$;
CREATE FUNCTION documents_pending(p_limit integer)
  RETURNS TABLE (organization_id uuid, document_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT d.organization_id, d.id FROM documents d
     WHERE d.status IN ('PENDING_SCAN', 'PROCESSING', 'WAITING_ALLOWANCE')
       AND d.updated_at < now() - interval '2 minutes'
     ORDER BY d.updated_at LIMIT p_limit
  $$;
CREATE FUNCTION deadlines_to_check(p_limit integer)
  RETURNS TABLE (organization_id uuid, deadline_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT d.organization_id, d.id FROM deadlines d
     WHERE d.status IN ('UPCOMING', 'DUE_SOON', 'OVERDUE') AND d.due_date IS NOT NULL
       AND d.due_date <= (now() AT TIME ZONE 'Asia/Kolkata')::date + 31
     ORDER BY d.due_date LIMIT p_limit
  $$;
REVOKE ALL ON FUNCTION documents_retention_due(integer), documents_pending(integer), deadlines_to_check(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION documents_retention_due(integer), documents_pending(integer), deadlines_to_check(integer) TO eigen_app;
