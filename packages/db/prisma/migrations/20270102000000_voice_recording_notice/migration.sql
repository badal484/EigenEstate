-- Whether calls that are recorded say so in the opening (ADR 0083). On by default; a company
-- owner may turn it off (owner decision, 10 Dec). Recording itself is "recording_enabled"; a
-- caller who objects still stops it. The table already has row-level security and its grants;
-- a new column needs neither.
ALTER TABLE "voice_settings" ADD COLUMN "recording_notice" BOOLEAN NOT NULL DEFAULT true;
