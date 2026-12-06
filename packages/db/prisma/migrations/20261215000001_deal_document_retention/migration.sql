-- Prompt 8 follow-up: deal documents are deleted once the company's "years after the deal
-- closes" have passed. The deal closes when it moves to a WON or LOST stage (its last stage
-- change; the deal's last update when none was recorded). Across companies through a narrow
-- function (ids and the close date only); `p_today` is the India date (moved in tests).
-- The function runs as the migration owner, which reads these through owner-only policies
-- (as for the other narrow functions); the app role gains nothing.
CREATE POLICY owner_read ON pipeline_stages FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY owner_read ON activities FOR SELECT TO CURRENT_USER USING (true);

CREATE FUNCTION documents_deal_retention_due(p_today date, p_limit integer)
  RETURNS TABLE (organization_id uuid, document_id uuid, closed_on date)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    SELECT d.organization_id, d.id, c.closed_on
      FROM documents d
      JOIN deals dl ON dl.id = d.deal_id
      JOIN pipeline_stages s ON s.id = dl.stage_id AND s.type <> 'OPEN'
      LEFT JOIN document_settings ds ON ds.organization_id = d.organization_id
      CROSS JOIN LATERAL (
        SELECT (COALESCE(
                  (SELECT max(a.created_at) FROM activities a
                    WHERE a.deal_id = dl.id AND a.type = 'STAGE_CHANGE'),
                  dl.updated_at) AT TIME ZONE 'Asia/Kolkata')::date AS closed_on
      ) c
     WHERE d.stage <> 'DELETED'
       AND d.status NOT IN ('INFECTED')
       AND (c.closed_on + make_interval(years => COALESCE(ds.deal_retention_years, 8)))::date < p_today
     ORDER BY c.closed_on
     LIMIT p_limit
  $$;
REVOKE ALL ON FUNCTION documents_deal_retention_due(date, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION documents_deal_retention_due(date, integer) TO eigen_app;
