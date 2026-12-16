-- Dedicated phone numbers (ADR 0095): each plan says how many numbers from our Plivo account its
-- fee includes and what each extra number costs a month. A Plivo local number costs us $2.50 a
-- month (about Rs 292 with 18% GST and a 3% card currency charge); Rs 749 keeps about 60%.
-- Older plan versions keep no number charge (0 included, Rs 0), so nothing changes for them.
ALTER TABLE "billing_plans" ADD COLUMN "included_numbers" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "extra_number_minor" BIGINT NOT NULL DEFAULT 0;

ALTER TABLE "billing_plans" ADD CONSTRAINT "billing_plans_numbers_check"
  CHECK (included_numbers >= 0 AND extra_number_minor >= 0);

-- The offered versions (plan version 3, ADR 0094) were published on 16 Dec 2026 and no company is on it yet: Starter
-- pays Rs 749 for every number; Growth and Enterprise include the first one.
UPDATE "billing_plans" SET "included_numbers" = 0, "extra_number_minor" = 74900
  WHERE code = 'STARTER' AND is_public;
UPDATE "billing_plans" SET "included_numbers" = 1, "extra_number_minor" = 74900
  WHERE code IN ('GROWTH', 'ENTERPRISE') AND is_public;
