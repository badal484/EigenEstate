-- Privacy hardening (Prompt 11): company export/deletion grace period & deletion certificate,
-- plus buyer (data principal) rights requests with due dates and legal-retention blocks.

ALTER TABLE privacy_requests
  ADD COLUMN scheduled_for TIMESTAMPTZ(3),
  ADD COLUMN cancelled_at TIMESTAMPTZ(3),
  ADD COLUMN cancelled_by_user_id UUID,
  ADD COLUMN export_storage_key TEXT,
  ADD COLUMN export_expires_at TIMESTAMPTZ(3),
  ADD COLUMN deletion_certificate JSONB;

CREATE TABLE data_principal_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  contact_name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('ACCESS_EXPORT', 'CORRECTION', 'ERASURE')),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'COMPLETED', 'PARTIALLY_BLOCKED', 'REJECTED')),
  requested_by_user_id UUID NOT NULL,
  due_at TIMESTAMPTZ(3) NOT NULL,
  notes TEXT,
  result_summary JSONB,
  completed_at TIMESTAMPTZ(3),
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT now()
);

CREATE INDEX data_principal_requests_org_idx ON data_principal_requests(organization_id, created_at DESC);
CREATE INDEX data_principal_requests_contact_idx ON data_principal_requests(organization_id, contact_id);

ALTER TABLE data_principal_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE data_principal_requests FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON data_principal_requests
  USING (
    organization_id = app_current_org_id()
    AND app_org_access_ok()
  )
  WITH CHECK (
    organization_id = app_current_org_id()
    AND app_org_access_ok()
  );

GRANT SELECT, INSERT, UPDATE ON data_principal_requests TO eigen_app;

-- Narrow SECURITY DEFINER helpers for DPDP erasure/company deletion without widening
-- eigen_app's least-privilege table grants on append-only/protected tables (messages, calls).
CREATE POLICY owner_privacy_delete ON knowledge_sources FOR DELETE TO eigen_owner USING (organization_id = app_current_org_id());
CREATE POLICY owner_privacy_delete ON messages FOR DELETE TO eigen_owner USING (organization_id = app_current_org_id());
CREATE POLICY owner_privacy_delete ON calls FOR DELETE TO eigen_owner USING (organization_id = app_current_org_id());
CREATE POLICY owner_privacy_delete ON documents FOR DELETE TO eigen_owner USING (organization_id = app_current_org_id());
CREATE POLICY owner_privacy_delete ON deals FOR DELETE TO eigen_owner USING (organization_id = app_current_org_id());
CREATE POLICY owner_privacy_delete ON contacts FOR DELETE TO eigen_owner USING (organization_id = app_current_org_id());

CREATE OR REPLACE FUNCTION privacy_erase_contact_messages(p_org_id uuid, p_contact_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_count integer;
BEGIN
  IF app_current_org_id() IS DISTINCT FROM p_org_id THEN
    RAISE EXCEPTION 'organization mismatch';
  END IF;
  DELETE FROM messages WHERE organization_id = p_org_id AND contact_id = p_contact_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION privacy_delete_company_data(p_org_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_knowledge integer;
  v_messages integer;
  v_calls integer;
  v_docs integer;
  v_deals integer;
  v_contacts integer;
BEGIN
  IF app_current_org_id() IS DISTINCT FROM p_org_id THEN
    RAISE EXCEPTION 'organization mismatch';
  END IF;
  DELETE FROM knowledge_sources WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_knowledge = ROW_COUNT;
  DELETE FROM messages WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_messages = ROW_COUNT;
  DELETE FROM calls WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_calls = ROW_COUNT;
  DELETE FROM documents WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_docs = ROW_COUNT;
  DELETE FROM deals WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_deals = ROW_COUNT;
  DELETE FROM contacts WHERE organization_id = p_org_id;
  GET DIAGNOSTICS v_contacts = ROW_COUNT;
  RETURN jsonb_build_object(
    'knowledgeItems', v_knowledge,
    'messages', v_messages,
    'calls', v_calls,
    'documents', v_docs,
    'deals', v_deals,
    'contacts', v_contacts
  );
END;
$$;

GRANT EXECUTE ON FUNCTION privacy_erase_contact_messages(uuid, uuid),
  privacy_delete_company_data(uuid) TO eigen_app;
