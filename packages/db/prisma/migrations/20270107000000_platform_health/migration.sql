-- Staff System health (ADR 0092): totals across all companies, never a company's rows. The
-- platform page ran these counts as eigen_app outside any company, where row-level security
-- hides every row, so it always showed 0 and "All systems healthy" (16 Dec: 26,110 outbox
-- events, the page saw 0). Counts and times only; test calls are left out.
CREATE FUNCTION platform_health_snapshot()
  RETURNS TABLE (
    outbox_pending bigint,
    outbox_oldest_seconds integer,
    outbox_failed_day bigint,
    webhook_failed_hour bigint,
    ai_cost_paise_hour bigint,
    calls_hour bigint,
    calls_failed_hour bigint,
    calls_speech_failed_hour bigint,
    calls_stuck bigint,
    calls_today bigint,
    voice_cost_paise_today bigint,
    last_call_at timestamptz
  )
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
    WITH today AS (
      SELECT (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata') AS since
    )
    SELECT
      (SELECT count(*) FROM outbox_events WHERE status = 'PENDING'),
      (SELECT coalesce(extract(epoch FROM now() - min(created_at))::int, 0)
         FROM outbox_events WHERE status = 'PENDING'),
      (SELECT count(*) FROM outbox_events
        WHERE status = 'FAILED' AND updated_at > now() - interval '1 day'),
      (SELECT count(*) FROM webhook_events
        WHERE status = 'FAILED' AND created_at > now() - interval '1 hour'),
      (SELECT coalesce(sum(cost_minor), 0)::bigint FROM advisor_turns
        WHERE created_at > now() - interval '1 hour'),
      (SELECT count(*) FROM calls WHERE NOT test_mode AND started_at > now() - interval '1 hour'),
      (SELECT count(*) FROM calls WHERE NOT test_mode AND status = 'FAILED'
          AND started_at > now() - interval '1 hour'),
      (SELECT count(*) FROM calls WHERE NOT test_mode
          AND failure_reason IN ('STT_FAILED', 'TTS_FAILED')
          AND started_at > now() - interval '1 hour'),
      (SELECT count(*) FROM calls WHERE NOT test_mode AND ended_at IS NULL
          AND status IN ('RINGING', 'IN_PROGRESS') AND started_at < now() - interval '30 minutes'),
      (SELECT count(*) FROM calls, today WHERE NOT test_mode AND started_at >= today.since),
      (SELECT coalesce(sum(telephony_minor + stt_minor + tts_minor + model_minor), 0)::bigint
         FROM calls, today WHERE NOT test_mode AND started_at >= today.since),
      (SELECT max(started_at) FROM calls WHERE NOT test_mode)
  $$;

REVOKE ALL ON FUNCTION platform_health_snapshot() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform_health_snapshot() TO eigen_app;
