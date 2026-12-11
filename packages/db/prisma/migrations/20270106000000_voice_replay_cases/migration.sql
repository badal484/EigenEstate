-- Replay tests (ADR 0089): a moment of a real call where the advisor did badly, replayed
-- against a new advisor prompt version before it goes live. The case points at the call's
-- own lines (never a copy), so deleting the call deletes its cases.
CREATE TABLE voice_replay_cases (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    UUID NOT NULL,
  call_id            UUID NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
  turn_seq           INT NOT NULL,
  tag                TEXT NOT NULL,
  expectation        TEXT,
  created_by_user_id UUID,
  last_version       TEXT,
  last_passed        BOOLEAN,
  last_why           TEXT,
  last_run_at        TIMESTAMPTZ(3),
  created_at         TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ(3) NOT NULL DEFAULT now()
);
CREATE INDEX voice_replay_cases_organization_id_idx ON voice_replay_cases (organization_id);
CREATE UNIQUE INDEX voice_replay_cases_call_turn_tag_key
  ON voice_replay_cases (call_id, turn_seq, tag);

ALTER TABLE voice_replay_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE voice_replay_cases FORCE ROW LEVEL SECURITY;
CREATE POLICY voice_replay_cases_org ON voice_replay_cases
  USING (organization_id = app_current_org_id() AND app_org_access_ok())
  WITH CHECK (organization_id = app_current_org_id() AND app_org_access_ok());

GRANT SELECT, INSERT, UPDATE, DELETE ON voice_replay_cases TO eigen_app;
CREATE TRIGGER voice_replay_cases_updated_at BEFORE UPDATE ON voice_replay_cases
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
