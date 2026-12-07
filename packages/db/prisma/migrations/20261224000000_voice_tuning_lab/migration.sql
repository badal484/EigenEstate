ALTER TABLE calls
  ADD COLUMN voice_profile_id UUID;

CREATE TABLE voice_listening_ratings (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rater_user_id UUID NOT NULL,
  locale        TEXT NOT NULL,
  voice_id      TEXT NOT NULL,
  sample_key    TEXT NOT NULL,
  pace          DOUBLE PRECISION NOT NULL DEFAULT 1.0,
  pitch         DOUBLE PRECISION NOT NULL DEFAULT 0.0,
  naturalness   INT NOT NULL,
  clarity       INT NOT NULL,
  warmth        INT NOT NULL,
  trust         INT NOT NULL,
  is_favorite   BOOLEAN NOT NULL DEFAULT false,
  notes         TEXT,
  created_at    TIMESTAMPTZ(3) NOT NULL DEFAULT now()
);
CREATE INDEX voice_listening_ratings_locale_voice_id_idx ON voice_listening_ratings (locale, voice_id);

ALTER TABLE voice_listening_ratings ENABLE ROW LEVEL SECURITY;
ALTER TABLE voice_listening_ratings FORCE ROW LEVEL SECURITY;
CREATE POLICY voice_listening_ratings_all ON voice_listening_ratings
  USING (true)
  WITH CHECK (true);

CREATE TABLE voice_profiles (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     UUID NOT NULL,
  name                TEXT NOT NULL,
  version             INT NOT NULL DEFAULT 1,
  is_active           BOOLEAN NOT NULL DEFAULT false,
  voice_by_locale     JSONB NOT NULL DEFAULT '{}'::jsonb,
  pace                DOUBLE PRECISION NOT NULL DEFAULT 1.0,
  pitch               DOUBLE PRECISION NOT NULL DEFAULT 0.0,
  model_config        JSONB NOT NULL DEFAULT '{}'::jsonb,
  endpointing_config  JSONB NOT NULL DEFAULT '{}'::jsonb,
  interruption_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  prompt_version      TEXT NOT NULL DEFAULT 'v3',
  created_by_user_id  UUID,
  created_at          TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  CONSTRAINT voice_profiles_organization_id_name_version_key UNIQUE (organization_id, name, version)
);
CREATE INDEX voice_profiles_organization_id_idx ON voice_profiles (organization_id);

ALTER TABLE voice_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE voice_profiles FORCE ROW LEVEL SECURITY;
CREATE POLICY voice_profiles_org ON voice_profiles
  USING (organization_id = app_current_org_id() AND app_org_access_ok())
  WITH CHECK (organization_id = app_current_org_id() AND app_org_access_ok());

CREATE TABLE voice_ab_tests (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   UUID NOT NULL,
  name              TEXT NOT NULL,
  profile_a_id      UUID NOT NULL,
  profile_b_id      UUID NOT NULL,
  split_pct_a       INT NOT NULL DEFAULT 50,
  status            TEXT NOT NULL DEFAULT 'RUNNING',
  winner_profile_id UUID,
  started_at        TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  ended_at          TIMESTAMPTZ(3),
  created_at        TIMESTAMPTZ(3) NOT NULL DEFAULT now()
);
CREATE INDEX voice_ab_tests_organization_id_idx ON voice_ab_tests (organization_id);

ALTER TABLE voice_ab_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE voice_ab_tests FORCE ROW LEVEL SECURITY;
CREATE POLICY voice_ab_tests_org ON voice_ab_tests
  USING (organization_id = app_current_org_id() AND app_org_access_ok())
  WITH CHECK (organization_id = app_current_org_id() AND app_org_access_ok());

CREATE TABLE call_review_tags (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  UUID NOT NULL,
  call_id          UUID NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
  turn_seq         INT,
  tag              TEXT NOT NULL,
  notes            TEXT,
  reviewer_user_id UUID,
  voice_profile_id UUID,
  created_at       TIMESTAMPTZ(3) NOT NULL DEFAULT now()
);
CREATE INDEX call_review_tags_organization_id_idx ON call_review_tags (organization_id);
CREATE INDEX call_review_tags_call_id_idx ON call_review_tags (call_id);

ALTER TABLE call_review_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_review_tags FORCE ROW LEVEL SECURITY;
CREATE POLICY call_review_tags_org ON call_review_tags
  USING (organization_id = app_current_org_id() AND app_org_access_ok())
  WITH CHECK (organization_id = app_current_org_id() AND app_org_access_ok());
