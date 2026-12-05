-- Documents waiting for the worker: new ones at once (stage RECEIVED), and ones that wait for
-- the scanner, the reader or the allowance again after two quiet minutes. Ids only.
CREATE OR REPLACE FUNCTION documents_pending(p_limit integer)
  RETURNS TABLE (organization_id uuid, document_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT d.organization_id, d.id FROM documents d
     WHERE d.status IN ('PENDING_SCAN', 'PROCESSING', 'WAITING_ALLOWANCE')
       AND (d.stage = 'RECEIVED' OR d.updated_at < now() - interval '2 minutes')
     ORDER BY d.updated_at LIMIT p_limit
  $$;
