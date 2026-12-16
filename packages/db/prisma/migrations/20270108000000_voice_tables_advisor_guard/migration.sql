-- The voice tuning lab (20261224) and replay tests (20270106) added four company tables
-- without the advisor guard every company table needs (advisor rule, ADR 0026): nothing in
-- the AI advisor's own context (db.withAdvisor) reads or writes them. Their writers are the
-- voice gateway, the call judge and the replay checker (system context) and the manager
-- pages (members), which the guard does not affect.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['voice_profiles', 'voice_ab_tests', 'call_review_tags', 'voice_replay_cases']
  LOOP
    EXECUTE format('CREATE POLICY advisor_guard ON %I AS RESTRICTIVE TO eigen_app USING (NOT app_is_advisor()) WITH CHECK (NOT app_is_advisor())', t);
  END LOOP;
END $$;
