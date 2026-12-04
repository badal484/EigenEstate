-- Company isolation with Postgres Row-Level Security (RLS).
--
-- How it works:
--   * The app connects as role eigen_app. It owns no tables and has no BYPASSRLS.
--   * withOrg(orgId, fn) in packages/db runs fn inside a transaction after
--     `set_config('app.org_id', orgId, true)` (the same as SET LOCAL).
--   * Every policy compares organization_id with that setting. With no setting,
--     nothing matches: queries return zero rows and writes are refused.
--   * FORCE ROW LEVEL SECURITY makes the rules apply even to the table owner.
--
-- Adding a table? See CLAUDE.md "How to add a new module". The guard test in
-- packages/db/test/rls-guard.int.test.ts fails if a table the app can reach
-- does not have RLS enabled and forced.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
CREATE FUNCTION app_current_org_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.org_id', true), '')::uuid $$;

CREATE FUNCTION app_current_user_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.user_id', true), '')::uuid $$;

-- Keeps updated_at correct for every write, including raw SQL.
CREATE FUNCTION set_updated_at() RETURNS trigger
  LANGUAGE plpgsql
  AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END $$;

CREATE TRIGGER organizations_updated_at BEFORE UPDATE ON organizations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER users_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER memberships_updated_at BEFORE UPDATE ON memberships
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER audit_events_updated_at BEFORE UPDATE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER outbox_events_updated_at BEFORE UPDATE ON outbox_events
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Emails are stored lower-case so uniqueness is case-insensitive.
ALTER TABLE users ADD CONSTRAINT users_email_lowercase CHECK (email = lower(email));

-- ---------------------------------------------------------------------------
-- Privileges for the app role (least privilege, no table ownership)
-- ---------------------------------------------------------------------------
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO eigen_app;
GRANT EXECUTE ON FUNCTION app_current_org_id(), app_current_user_id() TO eigen_app;

GRANT SELECT, INSERT, UPDATE ON organizations TO eigen_app;     -- archive, never delete
GRANT SELECT, INSERT, UPDATE ON users TO eigen_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON memberships TO eigen_app;
GRANT SELECT, INSERT ON audit_events TO eigen_app;              -- append-only
GRANT SELECT, INSERT, UPDATE ON outbox_events TO eigen_app;

-- ---------------------------------------------------------------------------
-- Row-Level Security
-- ---------------------------------------------------------------------------
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON organizations
  USING (id = app_current_org_id())
  WITH CHECK (id = app_current_org_id());

ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON memberships
  USING (organization_id = app_current_org_id())
  WITH CHECK (organization_id = app_current_org_id());

ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON audit_events
  USING (organization_id = app_current_org_id())
  WITH CHECK (organization_id = app_current_org_id());

ALTER TABLE outbox_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE outbox_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON outbox_events
  USING (organization_id = app_current_org_id())
  WITH CHECK (organization_id = app_current_org_id());

-- Users are global, but a user row is only visible inside a company the user
-- belongs to (the memberships sub-query is itself limited by RLS to the
-- current company), or to that same user (app.user_id).
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
CREATE POLICY users_select ON users FOR SELECT
  USING (
    id = app_current_user_id()
    OR EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = users.id)
  );
CREATE POLICY users_insert ON users FOR INSERT
  WITH CHECK (id = app_current_user_id());
CREATE POLICY users_update ON users FOR UPDATE
  USING (
    id = app_current_user_id()
    OR EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = users.id)
  )
  WITH CHECK (
    id = app_current_user_id()
    OR EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = users.id)
  );
-- No DELETE policy on users: deleting people is not allowed from the app.

-- ---------------------------------------------------------------------------
-- Outbox relay (cross-company, but narrow)
--
-- The worker must find new events from every company. Instead of giving the
-- app role broad access, it may only call these two functions. They run as the
-- migration owner (SECURITY DEFINER), and only the owner has a policy that sees
-- all outbox rows. Handlers then run inside withOrg(event.organization_id).
-- ---------------------------------------------------------------------------
CREATE POLICY outbox_relay ON outbox_events TO CURRENT_USER
  USING (true) WITH CHECK (true);

-- Claims up to p_limit events that are ready (PENDING and due), plus events
-- stuck in QUEUED for longer than p_requeue_after (e.g. the worker crashed).
CREATE FUNCTION outbox_claim_batch(p_limit integer, p_requeue_after interval)
  RETURNS TABLE (id uuid, organization_id uuid, type text)
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    UPDATE outbox_events o
       SET status = 'QUEUED', updated_at = now()
     WHERE o.id IN (
       SELECT e.id FROM outbox_events e
        WHERE (e.status = 'PENDING' AND e.available_at <= now())
           OR (e.status = 'QUEUED' AND e.updated_at < now() - p_requeue_after)
        ORDER BY e.created_at
        LIMIT LEAST(GREATEST(p_limit, 1), 500)
        FOR UPDATE SKIP LOCKED)
    RETURNING o.id, o.organization_id, o.type
  $$;

-- Reconciliation report: counts per problem plus a sample of problem events.
-- Returns ids, company ids and types only (never payloads).
CREATE FUNCTION outbox_problem_report(p_stuck_after interval, p_sample_limit integer)
  RETURNS TABLE (
    problem text,
    event_id uuid,
    organization_id uuid,
    type text,
    attempts integer,
    last_error text,
    since timestamptz,
    total bigint)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    WITH problems AS (
      SELECT CASE WHEN e.status = 'FAILED' THEN 'failed' ELSE 'stuck' END AS problem,
             e.id, e.organization_id, e.type, e.attempts, e.last_error, e.updated_at AS since
        FROM outbox_events e
       WHERE e.status = 'FAILED'
          OR (e.status IN ('PENDING', 'QUEUED') AND e.created_at < now() - p_stuck_after)
    ), ranked AS (
      SELECT p.*, count(*) OVER (PARTITION BY p.problem) AS total,
             row_number() OVER (PARTITION BY p.problem ORDER BY p.since) AS rn
        FROM problems p
    )
    SELECT r.problem, r.id, r.organization_id, r.type, r.attempts,
           left(r.last_error, 500), r.since, r.total
      FROM ranked r
     WHERE r.rn <= LEAST(GREATEST(p_sample_limit, 0), 200)
     ORDER BY r.problem, r.since
  $$;

REVOKE ALL ON FUNCTION outbox_claim_batch(integer, interval) FROM PUBLIC;
REVOKE ALL ON FUNCTION outbox_problem_report(interval, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION outbox_claim_batch(integer, interval) TO eigen_app;
GRANT EXECUTE ON FUNCTION outbox_problem_report(interval, integer) TO eigen_app;

-- pgvector lives in the "extensions" schema (created by the database setup,
-- because creating it needs a superuser). Fail early if it is missing.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    RAISE EXCEPTION 'pgvector extension missing: run pnpm db:setup (or recreate the Docker database)';
  END IF;
END $$;
