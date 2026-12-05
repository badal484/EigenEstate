-- The first document with the same fingerprint in the company (id only). A duplicate is linked to
-- it and never processed or billed twice, even when the uploader cannot see the first one.
CREATE FUNCTION document_duplicate_of(p_sha256 text) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT d.id FROM documents d
     WHERE d.organization_id = app_current_org_id() AND d.sha256 = p_sha256
       AND d.status NOT IN ('DUPLICATE', 'INFECTED') AND d.parent_id IS NULL
     ORDER BY d.created_at LIMIT 1
  $$;
REVOKE ALL ON FUNCTION document_duplicate_of(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION document_duplicate_of(text) TO eigen_app;

-- Pages read this month by the company (allowance), counted across everyone's documents.
CREATE FUNCTION document_pages_this_month() RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT COALESCE(SUM(d.page_count), 0)::int FROM documents d
     WHERE d.organization_id = app_current_org_id()
       AND d.status NOT IN ('DUPLICATE', 'INFECTED')
       AND d.created_at >= date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'
  $$;
REVOKE ALL ON FUNCTION document_pages_this_month() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION document_pages_this_month() TO eigen_app;
