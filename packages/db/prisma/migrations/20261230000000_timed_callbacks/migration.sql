-- Timed callbacks (ADR 0078): the AI asks the buyer when they are free and books a call from
-- the team at that time. A task can carry an exact time; the worker reminds the person before
-- it and alerts the owners and admins when it is missed.
ALTER TABLE crm_tasks ADD COLUMN due_at TIMESTAMPTZ(3);
ALTER TABLE crm_tasks ADD COLUMN reminder_sent_at TIMESTAMPTZ(3);
ALTER TABLE crm_tasks ADD COLUMN missed_alert_sent_at TIMESTAMPTZ(3);
CREATE INDEX crm_tasks_due_at_open_idx ON crm_tasks (due_at) WHERE status = 'OPEN' AND due_at IS NOT NULL;

-- Callbacks that need a reminder (10 minutes before) or a missed-call alert (30 minutes after,
-- still open), across companies. Returns only ids; the worker reads each inside its company.
CREATE FUNCTION crm_due_callback_alerts(p_limit integer)
  RETURNS TABLE (organization_id uuid, task_id uuid, kind text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    (SELECT t.organization_id, t.id, 'REMIND'::text FROM crm_tasks t
      WHERE t.status = 'OPEN' AND t.due_at IS NOT NULL AND t.reminder_sent_at IS NULL
        AND t.due_at > now() - interval '30 minutes' AND t.due_at <= now() + interval '10 minutes'
      ORDER BY t.due_at LIMIT p_limit)
    UNION ALL
    (SELECT t.organization_id, t.id, 'MISSED'::text FROM crm_tasks t
      WHERE t.status = 'OPEN' AND t.due_at IS NOT NULL AND t.missed_alert_sent_at IS NULL
        AND t.due_at <= now() - interval '30 minutes' AND t.due_at > now() - interval '2 days'
      ORDER BY t.due_at LIMIT p_limit)
  $$;
REVOKE ALL ON FUNCTION crm_due_callback_alerts(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm_due_callback_alerts(integer) TO eigen_app;
