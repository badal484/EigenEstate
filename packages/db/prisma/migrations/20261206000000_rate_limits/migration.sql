-- Rate-limit counters in Postgres, so every API process shares the same limits.
CREATE TABLE "rate_limit_counters" (
    "key_hash" TEXT NOT NULL,
    "window_started_at" TIMESTAMPTZ(3) NOT NULL,
    "hits" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "rate_limit_counters_pkey" PRIMARY KEY ("key_hash")
);
CREATE INDEX "rate_limit_counters_window_started_at_idx" ON "rate_limit_counters"("window_started_at");

ALTER TABLE rate_limit_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE rate_limit_counters FORCE ROW LEVEL SECURITY;
-- Only the owner (through the functions below) touches the rows; the app role has no grants.
CREATE POLICY owner_all ON rate_limit_counters TO CURRENT_USER USING (true) WITH CHECK (true);
CREATE TRIGGER rate_limit_counters_updated_at BEFORE UPDATE ON rate_limit_counters
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Counts one attempt for a key in a fixed window. Returns true while within the limit.
-- One atomic statement: parallel requests from several processes are counted exactly.
CREATE FUNCTION rate_limit_take(p_key_hash text, p_limit integer, p_window_ms integer)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  DECLARE
    v_hits integer;
    v_window interval := make_interval(secs => p_window_ms / 1000.0);
  BEGIN
    IF p_key_hash !~ '^[0-9a-f]{64}$' THEN
      RAISE EXCEPTION 'rate_limit_take: key must be a sha256 hex hash';
    END IF;
    INSERT INTO rate_limit_counters AS c (key_hash, window_started_at, hits)
    VALUES (p_key_hash, clock_timestamp(), 1)
    ON CONFLICT (key_hash) DO UPDATE SET
      window_started_at = CASE WHEN c.window_started_at <= clock_timestamp() - v_window
                               THEN clock_timestamp() ELSE c.window_started_at END,
      hits = CASE WHEN c.window_started_at <= clock_timestamp() - v_window
                  THEN 1 ELSE c.hits + 1 END
    RETURNING hits INTO v_hits;
    RETURN v_hits <= p_limit;
  END $$;

-- Removes counters whose window ended long ago (called by the nightly job).
CREATE FUNCTION rate_limit_prune(p_older_than interval) RETURNS integer
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    WITH gone AS (DELETE FROM rate_limit_counters
                   WHERE window_started_at < clock_timestamp() - p_older_than RETURNING 1)
    SELECT count(*)::int FROM gone
  $$;

REVOKE ALL ON FUNCTION rate_limit_take(text, integer, integer), rate_limit_prune(interval) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rate_limit_take(text, integer, integer), rate_limit_prune(interval) TO eigen_app;
