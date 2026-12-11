-- How well the live speech-to-text heard each caller line (ADR 0086, owner, 11 Dec: "it didn't
-- hear correct words from the client"): the line is heard a second time by a slower, more
-- accurate transcription, and only two numbers are kept: the words in that second listen and
-- how many words the live line got wrong. Never the second listen's words themselves.
-- The table already has row-level security and its grants; new columns need neither.
ALTER TABLE "call_turns" ADD COLUMN "hearing_words" INTEGER;
ALTER TABLE "call_turns" ADD COLUMN "hearing_edits" INTEGER;
