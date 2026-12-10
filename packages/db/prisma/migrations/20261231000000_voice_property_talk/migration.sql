-- Whether the AI may talk about specific homes on calls (ADR 0079). Off by default: on calls the
-- advisor takes the requirement and books the team's call; the team shares options. The table
-- already has row-level security and its grants; a new column needs neither.
ALTER TABLE "voice_settings" ADD COLUMN "property_talk" BOOLEAN NOT NULL DEFAULT false;
