-- Results of the two lead-call openings (ADR 0097). Read only, numbers only: no words, names or
-- numbers of customers come out. Run with psql as the admin login.
-- Counted: the first call to each person on which a person (not a voicemail or a screening
-- assistant) heard the opening after "am I speaking with X?".
--   stayed       spoke at least twice after the opening
--   left         hung up after saying at most one thing
--   not_looking  said they are not interested
--   callback     asked for or agreed to a call back
-- Do not decide before about 400 people per opening: fewer can differ by luck alone.
WITH tested AS (
  SELECT c.id, c.contact_id, c.organization_id, c.started_at, c.outcome, c.briefing,
         c.briefing->>'openingTest' AS opening
    FROM calls c
   WHERE c.briefing->>'openingTest' IN ('A', 'B')
     AND c.answered_at IS NOT NULL AND c.ended_at IS NOT NULL AND NOT c.test_mode
), heard AS (
  SELECT t.*, (SELECT min(l.seq) FROM call_turns l
                WHERE l.call_id = t.id AND l.speaker = 'AGENT'
                  AND l.text IN (SELECT value FROM jsonb_each_text(t.briefing->'leadFollowUps'))
              ) AS opening_seq
    FROM tested t
   WHERE t.briefing->>'screeningState' IS NULL
     AND NOT EXISTS (SELECT 1 FROM call_turns l
                      WHERE l.call_id = t.id AND l.speaker = 'CALLER'
                        AND l.text ~* 'not available|voicemail|the tone|leave a message|stay on the line|reason for calling|if this person')
), first_call AS (
  SELECT DISTINCT ON (organization_id, contact_id) *
    FROM heard WHERE opening_seq IS NOT NULL
   ORDER BY organization_id, contact_id, started_at
), counted AS (
  SELECT f.opening, f.outcome,
         (SELECT count(*) FROM call_turns l
           WHERE l.call_id = f.id AND l.speaker = 'CALLER' AND l.seq > f.opening_seq) AS replies,
         EXISTS (SELECT 1 FROM call_turns l
                  WHERE l.call_id = f.id AND l.speaker = 'SYSTEM'
                    AND l.text LIKE 'The caller hung up%') AS hung_up
    FROM first_call f
)
SELECT opening,
       count(*)::int AS people,
       (count(*) FILTER (WHERE replies >= 2))::int AS stayed,
       round(100.0 * count(*) FILTER (WHERE replies >= 2) / count(*))::int AS stayed_percent,
       (count(*) FILTER (WHERE replies <= 1 AND hung_up))::int AS "left",
       (count(*) FILTER (WHERE outcome = 'NOT_INTERESTED'))::int AS not_looking,
       (count(*) FILTER (WHERE outcome = 'CALLBACK_REQUESTED'))::int AS callback
  FROM counted GROUP BY opening ORDER BY opening;
