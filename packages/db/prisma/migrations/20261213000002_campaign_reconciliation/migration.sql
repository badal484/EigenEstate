-- Nightly reconciliation for campaigns and journeys (ids and a problem name only):
--   enrollment_stuck      a campaign contact has been "in progress" for over an hour
--   campaign_past_end     a campaign is still scheduled or running an hour after its end
--   journey_overdue       a journey step is more than an hour late
--   journey_waiting_long  a journey has waited for an AI call for over a day
CREATE FUNCTION campaign_reconciliation_report(p_limit integer)
  RETURNS TABLE (organization_id uuid, item_id uuid, problem text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT e.organization_id, e.id, 'enrollment_stuck' FROM campaign_enrollments e
     WHERE e.status = 'IN_PROGRESS' AND e.started_at < now() - interval '1 hour'
    UNION ALL
    SELECT c.organization_id, c.id, 'campaign_past_end' FROM campaigns c
     WHERE c.status IN ('SCHEDULED', 'RUNNING') AND c.end_at < now() - interval '1 hour'
    UNION ALL
    SELECT j.organization_id, j.id, 'journey_overdue' FROM journey_enrollments j
     WHERE j.status = 'ACTIVE' AND j.next_run_at < now() - interval '1 hour'
    UNION ALL
    SELECT j.organization_id, j.id, 'journey_waiting_long' FROM journey_enrollments j
     WHERE j.status = 'ACTIVE' AND j.waiting_for LIKE 'CALL:%'
       AND j.updated_at < now() - interval '1 day'
    LIMIT p_limit
  $$;

REVOKE ALL ON FUNCTION campaign_reconciliation_report(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION campaign_reconciliation_report(integer) TO eigen_app;
