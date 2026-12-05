-- Campaign and journey sends get the lowest hub priority (Prompt 7). A separate migration:
-- a new enum value cannot be used in the transaction that adds it.
ALTER TYPE "MessagePriority" ADD VALUE 'BULK';

-- Follow-up journeys may fill empty requirement fields (never overwrite: a different value
-- becomes a suggestion), recorded as their own source.
ALTER TYPE "RequirementSource" ADD VALUE 'AUTOMATION';
