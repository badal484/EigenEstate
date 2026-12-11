-- The advisor prompt set a call ran on ("v19@<hash>"), so call quality can be compared per
-- prompt version (ADR 0088). Older calls stay null.
ALTER TABLE "calls" ADD COLUMN "prompt_version" TEXT;
