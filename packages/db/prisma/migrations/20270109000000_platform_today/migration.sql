-- Staff "Today" page and company page (ADR 0093): numbers only, never a company's records.
-- Calls are grouped as: reached a person (COMPLETED or TRANSFERRED), voicemail or call
-- screener, no answer (other NO_ANSWER and BUSY) and failed. Test calls are left out.

CREATE FUNCTION platform_today()
  RETURNS TABLE (
    reached_today bigint,
    machine_today bigint,
    no_answer_today bigint,
    failed_today bigint,
    callbacks_today bigint,
    visits_today bigint,
    live_now bigint,
    ai_cost_paise_today bigint,
    money_in_paise_month bigint,
    invoices_month bigint,
    tickets_waiting bigint
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  DECLARE
    v_day timestamptz := date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata';
    v_month timestamptz := date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata';
  BEGIN
    IF NOT app_is_platform_admin() THEN
      RAISE EXCEPTION 'platform admin required' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN QUERY SELECT
      count(*) FILTER (WHERE c.status IN ('COMPLETED', 'TRANSFERRED')),
      count(*) FILTER (WHERE c.status = 'NO_ANSWER' AND c.failure_reason IN ('VOICEMAIL', 'CALL_SCREENER')),
      count(*) FILTER (WHERE c.status IN ('NO_ANSWER', 'BUSY')
                         AND c.failure_reason IS DISTINCT FROM 'VOICEMAIL'
                         AND c.failure_reason IS DISTINCT FROM 'CALL_SCREENER'),
      count(*) FILTER (WHERE c.status = 'FAILED'),
      count(*) FILTER (WHERE c.status IN ('COMPLETED', 'TRANSFERRED') AND c.outcome = 'CALLBACK_REQUESTED'),
      count(*) FILTER (WHERE c.outcome = 'VISIT_BOOKED'),
      (SELECT count(*) FROM calls l WHERE NOT l.test_mode AND l.ended_at IS NULL
          AND l.status IN ('RINGING', 'IN_PROGRESS') AND l.started_at > now() - interval '30 minutes'),
      (SELECT coalesce(sum(t.cost_minor), 0)::bigint FROM advisor_turns t WHERE t.created_at >= v_day),
      (SELECT coalesce(sum(i.paid_minor), 0)::bigint FROM invoices i
        WHERE i.kind = 'INVOICE' AND i.paid_at >= v_month),
      (SELECT count(*) FROM invoices i WHERE i.kind = 'INVOICE' AND i.created_at >= v_month),
      (SELECT count(*) FROM support_tickets s
        WHERE s.status IN ('NEW', 'OPEN')
          AND coalesce(s.last_customer_reply_at, s.created_at) < now() - interval '4 hours'
          AND (s.last_staff_reply_at IS NULL
               OR s.last_staff_reply_at < coalesce(s.last_customer_reply_at, s.created_at)))
    FROM calls c WHERE NOT c.test_mode AND c.started_at >= v_day;
  END $$;

CREATE FUNCTION platform_company_stats(p_org uuid)
  RETURNS TABLE (
    organization_id uuid,
    name text,
    type text,
    city text,
    status text,
    created_at timestamptz,
    billing_status text,
    trial_ends_at timestamptz,
    plan_name jsonb,
    wallet_paise bigint,
    unpaid_paise bigint,
    calls_today bigint,
    calls_7d bigint,
    calls_30d bigint,
    reached_30d bigint,
    machine_30d bigint,
    no_answer_30d bigint,
    failed_30d bigint,
    callbacks_30d bigint,
    visits_30d bigint,
    phone_cost_paise_30d bigint,
    ai_cost_paise_30d bigint,
    contacts bigint,
    members bigint,
    last_active_at timestamptz,
    last_call_at timestamptz,
    numbers_active bigint,
    numbers_declared bigint,
    whatsapp_connected boolean,
    email_connected boolean
  )
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  DECLARE
    v_day timestamptz := date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata';
  BEGIN
    PERFORM platform_require_admin('platform.companies.stats', p_org, '{}'::jsonb);
    RETURN QUERY
      WITH cs AS (
        SELECT c.organization_id AS org,
               count(*) FILTER (WHERE c.started_at >= v_day) AS today,
               count(*) FILTER (WHERE c.started_at > now() - interval '7 days') AS d7,
               count(*) AS d30,
               count(*) FILTER (WHERE c.status IN ('COMPLETED', 'TRANSFERRED')) AS reached,
               count(*) FILTER (WHERE c.status = 'NO_ANSWER' AND c.failure_reason IN ('VOICEMAIL', 'CALL_SCREENER')) AS machine,
               count(*) FILTER (WHERE c.status IN ('NO_ANSWER', 'BUSY')
                                  AND c.failure_reason IS DISTINCT FROM 'VOICEMAIL'
                                  AND c.failure_reason IS DISTINCT FROM 'CALL_SCREENER') AS no_answer,
               count(*) FILTER (WHERE c.status = 'FAILED') AS failed,
               count(*) FILTER (WHERE c.status IN ('COMPLETED', 'TRANSFERRED') AND c.outcome = 'CALLBACK_REQUESTED') AS callbacks,
               count(*) FILTER (WHERE c.outcome = 'VISIT_BOOKED') AS visits,
               coalesce(sum(c.telephony_minor), 0)::bigint AS phone_cost,
               max(c.started_at) AS last_call
          FROM calls c
         WHERE NOT c.test_mode AND c.started_at > now() - interval '30 days'
           AND (p_org IS NULL OR c.organization_id = p_org)
         GROUP BY c.organization_id
      )
      SELECT o.id, o.name, o.type::text, o.city, o.status::text, o.created_at,
             a.status::text, a.trial_ends_at, p.name::jsonb,
             (SELECT coalesce(sum(CASE WHEN w.kind = 'CREDIT' THEN w.amount_minor ELSE -w.amount_minor END), 0)::bigint
                FROM wallet_entries w WHERE w.organization_id = o.id),
             (SELECT coalesce(sum(i.total_minor - i.paid_minor - i.tds_minor), 0)::bigint FROM invoices i
               WHERE i.organization_id = o.id AND i.kind = 'INVOICE' AND i.status = 'ISSUED'),
             coalesce(cs.today, 0), coalesce(cs.d7, 0), coalesce(cs.d30, 0), coalesce(cs.reached, 0),
             coalesce(cs.machine, 0), coalesce(cs.no_answer, 0), coalesce(cs.failed, 0),
             coalesce(cs.callbacks, 0), coalesce(cs.visits, 0), coalesce(cs.phone_cost, 0)::bigint,
             (SELECT coalesce(sum(t.cost_minor), 0)::bigint FROM advisor_turns t
               WHERE t.organization_id = o.id AND t.created_at > now() - interval '30 days'),
             (SELECT count(*) FROM contacts k WHERE k.organization_id = o.id AND k.merged_into_id IS NULL),
             (SELECT count(*) FROM memberships m WHERE m.organization_id = o.id AND m.status = 'ACTIVE'),
             (SELECT max(u.last_login_at) FROM memberships m JOIN users u ON u.id = m.user_id
               WHERE m.organization_id = o.id AND m.status = 'ACTIVE'),
             cs.last_call,
             (SELECT count(*) FROM phone_numbers n WHERE n.organization_id = o.id AND n.status = 'ACTIVE'),
             (SELECT count(*) FROM phone_numbers n WHERE n.organization_id = o.id AND n.status = 'ACTIVE'
                 AND n.a2p_declared_at IS NOT NULL),
             EXISTS (SELECT 1 FROM channel_connections x WHERE x.organization_id = o.id
                       AND x.channel = 'WHATSAPP' AND x.status = 'ACTIVE'),
             EXISTS (SELECT 1 FROM channel_connections x WHERE x.organization_id = o.id
                       AND x.channel = 'EMAIL' AND x.status = 'ACTIVE')
        FROM organizations o
        LEFT JOIN billing_accounts a ON a.organization_id = o.id
        LEFT JOIN billing_plans p ON p.id = a.plan_id
        LEFT JOIN cs ON cs.org = o.id
       WHERE p_org IS NULL OR o.id = p_org
       ORDER BY o.name
       LIMIT 500;
  END $$;

REVOKE ALL ON FUNCTION platform_today(), platform_company_stats(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform_today(), platform_company_stats(uuid) TO eigen_app;
