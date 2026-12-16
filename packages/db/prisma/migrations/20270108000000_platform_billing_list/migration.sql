-- Staff billing list: also return the plan's names and the trial end, so the page can say
-- "Internal plan, free until 31 Dec 2030" in words instead of a plan code and "Free trial".
DROP FUNCTION billing_platform_accounts(integer, integer);
CREATE FUNCTION billing_platform_accounts(p_limit integer, p_offset integer)
  RETURNS TABLE (organization_id uuid, name text, plan_code text, plan_version integer, status text,
                 unpaid_count bigint, unpaid_minor bigint, wallet_minor bigint, total bigint,
                 plan_name jsonb, trial_ends_at timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  BEGIN
    PERFORM platform_require_admin('platform.billing.listed', NULL, '{}'::jsonb);
    RETURN QUERY
      SELECT o.id, o.name, p.code, p.version, a.status::text,
             (SELECT count(*) FROM invoices i WHERE i.organization_id = o.id AND i.kind = 'INVOICE' AND i.status = 'ISSUED'),
             (SELECT COALESCE(sum(i.total_minor - i.paid_minor - i.tds_minor), 0)::bigint FROM invoices i
               WHERE i.organization_id = o.id AND i.kind = 'INVOICE' AND i.status = 'ISSUED'),
             (SELECT COALESCE(sum(CASE WHEN w.kind = 'CREDIT' THEN w.amount_minor ELSE -w.amount_minor END), 0)::bigint
                FROM wallet_entries w WHERE w.organization_id = o.id),
             count(*) OVER (),
             p.name::jsonb, a.trial_ends_at
        FROM billing_accounts a JOIN organizations o ON o.id = a.organization_id
        JOIN billing_plans p ON p.id = a.plan_id
       ORDER BY o.name LIMIT p_limit OFFSET p_offset;
  END $$;
REVOKE ALL ON FUNCTION billing_platform_accounts(integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing_platform_accounts(integer, integer) TO eigen_app;
