-- Prompt 12: Voice AI quality, pre-call briefing, cross-channel memory, playbooks, and coaching.

ALTER TABLE contacts
  ADD COLUMN relationship_summary TEXT,
  ADD COLUMN relationship_summary_version INT NOT NULL DEFAULT 0,
  ADD COLUMN relationship_summary_updated_at TIMESTAMPTZ(3),
  ADD COLUMN form_of_address TEXT;

ALTER TABLE voice_settings
  ADD COLUMN speech_speed DOUBLE PRECISION NOT NULL DEFAULT 1.0,
  ADD COLUMN speech_warmth TEXT NOT NULL DEFAULT 'warm',
  ADD COLUMN vad_sensitivity TEXT NOT NULL DEFAULT 'normal',
  ADD COLUMN noise_profile TEXT NOT NULL DEFAULT 'phone';

ALTER TABLE calls
  ADD COLUMN playbook_goal TEXT,
  ADD COLUMN playbook_stage TEXT,
  ADD COLUMN briefing JSONB,
  ADD COLUMN quality_score INT,
  ADD COLUMN quality_breakdown JSONB,
  ADD COLUMN coaching_notes TEXT,
  ADD COLUMN needs_coaching BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN latency_p50_ms INT,
  ADD COLUMN latency_p95_ms INT;

ALTER TABLE call_turns
  ADD COLUMN playbook_stage TEXT,
  ADD COLUMN barge_in BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS calls_org_coaching_idx ON calls (organization_id, needs_coaching) WHERE needs_coaching = true;
