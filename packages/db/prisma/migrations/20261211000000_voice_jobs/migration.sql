-- Voice background jobs (Prompt 6): ended calls whose after-call work has not run yet.
-- Ids only, like the other narrow cross-company lookups.
CREATE FUNCTION voice_after_call_due(p_limit integer)
  RETURNS TABLE (organization_id uuid, call_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT c.organization_id, c.id FROM calls c
     WHERE c.ended_at IS NOT NULL AND c.after_call_done_at IS NULL
     ORDER BY c.ended_at LIMIT p_limit
  $$;

REVOKE ALL ON FUNCTION voice_after_call_due(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION voice_after_call_due(integer) TO eigen_app;
