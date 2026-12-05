-- The worker visits EVERY scheduled or running campaign each pass, page by page (by id). The
-- first version returned the first 50 by updated_at, which a tick does not change, so with
-- more than 50 active campaigns (all companies together) some were never processed.
DROP FUNCTION campaigns_active(integer);
CREATE FUNCTION campaigns_active(p_after uuid, p_limit integer)
  RETURNS TABLE (organization_id uuid, campaign_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT c.organization_id, c.id FROM campaigns c
     WHERE c.status IN ('SCHEDULED', 'RUNNING')
       AND (p_after IS NULL OR c.id > p_after)
     ORDER BY c.id LIMIT p_limit
  $$;
REVOKE ALL ON FUNCTION campaigns_active(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION campaigns_active(uuid, integer) TO eigen_app;
