-- Nightly reconciliation (sync rule 5): CRM consistency checks across companies.
-- Returns ids only (no personal data). Read by the worker; nothing is changed automatically:
-- a person decides (sync rule 4).
CREATE POLICY owner_read ON bookings FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY owner_read ON import_jobs FOR SELECT TO CURRENT_USER USING (true);

CREATE FUNCTION crm_reconciliation_report(p_limit integer)
  RETURNS TABLE (check_name text, organization_id uuid, entity_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    (SELECT 'UNIT_ON_HOLD_WITHOUT_HOLD'::text, u.organization_id, u.id FROM units u
      WHERE u.status = 'ON_HOLD'
        AND NOT EXISTS (SELECT 1 FROM holds h WHERE h.unit_id = u.id AND h.status = 'ACTIVE'))
    UNION ALL
    (SELECT 'UNIT_BOOKED_WITHOUT_BOOKING', u.organization_id, u.id FROM units u
      WHERE u.status = 'BOOKED'
        AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.unit_id = u.id AND b.status = 'ACTIVE'))
    UNION ALL
    (SELECT 'BOOKING_UNIT_NOT_BOOKED', b.organization_id, b.id FROM bookings b
       JOIN units u ON u.id = b.unit_id
      WHERE b.status = 'ACTIVE' AND u.status NOT IN ('BOOKED', 'SOLD'))
    UNION ALL
    (SELECT 'HOLD_OVERDUE', h.organization_id, h.id FROM holds h
      WHERE h.status = 'ACTIVE' AND h.expires_at < now() - interval '15 minutes')
    UNION ALL
    (SELECT 'IMPORT_STUCK', j.organization_id, j.id FROM import_jobs j
      WHERE j.status IN ('QUEUED', 'RUNNING') AND j.updated_at < now() - interval '1 hour')
    LIMIT p_limit
  $$;
REVOKE ALL ON FUNCTION crm_reconciliation_report(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm_reconciliation_report(integer) TO eigen_app;
