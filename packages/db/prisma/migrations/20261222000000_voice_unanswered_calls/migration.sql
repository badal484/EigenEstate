-- Calls that rang and were never answered: the phone network gives up after 30 seconds, so a
-- call still RINGING after a few minutes had no answer (the report was lost, or the simulated
-- network was never told). Ids only, like voice_stale_calls.
CREATE FUNCTION voice_unanswered_calls(p_minutes integer, p_limit integer)
  RETURNS TABLE (organization_id uuid, call_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT c.organization_id, c.id FROM calls c
     WHERE c.status = 'RINGING' AND c.answered_at IS NULL AND c.ended_at IS NULL
       AND c.started_at < now() - make_interval(mins => p_minutes)
     ORDER BY c.started_at LIMIT p_limit
  $$;

REVOKE ALL ON FUNCTION voice_unanswered_calls(integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION voice_unanswered_calls(integer, integer) TO eigen_app;
