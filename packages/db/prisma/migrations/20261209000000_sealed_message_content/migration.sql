-- A customer's one-time verification code must reach the worker, but its text is never stored
-- in readable form. It is kept encrypted with the company's data key until the message is sent
-- (or fails, or is older than 15 minutes), then erased.
ALTER TABLE "messages" ADD COLUMN "sealed_content" TEXT;
