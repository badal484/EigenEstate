-- Pay before access (ADR 0075), part 1: new enum values. They are committed in their own
-- migration because Postgres refuses to use a new enum value in the transaction that adds it.
ALTER TYPE "BillingStatus" ADD VALUE IF NOT EXISTS 'AWAITING_PAYMENT';
ALTER TYPE "BillingPaymentPurpose" ADD VALUE IF NOT EXISTS 'PLAN_START';
