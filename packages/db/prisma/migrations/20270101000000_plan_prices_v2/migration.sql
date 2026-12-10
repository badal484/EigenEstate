-- Plan prices, version 2 (owner approved, 10 Dec 2026; costs and reasons in ADR 0080).
-- Each plan gets the next free version (staff may already have saved one); companies on an older
-- version keep it until they change plan, and older versions are no longer offered.
-- Amounts are paise, GST extra. Voice minutes cost us about ₹3.50 each, so no plan sells an
-- extra minute below ₹6 (the floor is ₹5). Message costs (WhatsApp, SMS) stay pass-through
-- from the wallet; CAMPAIGN_SENDS is our own fee per campaign contact.
UPDATE billing_plans SET is_public = false WHERE code IN ('STARTER', 'GROWTH', 'ENTERPRISE');

INSERT INTO billing_plans (code, version, name, monthly_price_minor, yearly_price_minor, included_seats,
                           extra_seat_minor, allowances, overage_rates, features, trial_days, is_public, sort_order,
                           support_targets)
SELECT v.code, (SELECT max(version) + 1 FROM billing_plans m WHERE m.code = v.code), p.name, v.monthly, v.yearly, v.seats, v.extra_seat, v.allowances::jsonb,
       v.overage::jsonb, v.features::jsonb, 0, true, p.sort_order, p.support_targets
FROM (VALUES
  -- Starter: no minutes included; AI calls pay as you go at ₹9 a minute from the wallet.
  ('STARTER', 299900, 2999000, 3, 79900,
   '{"AI_TURNS":2000,"VOICE_MINUTES":0,"DOCUMENT_PAGES":1000,"CAMPAIGN_SENDS":5000}',
   '{"AI_TURNS":200,"VOICE_MINUTES":900,"DOCUMENT_PAGES":300,"CAMPAIGN_SENDS":50}',
   '{"voice":true,"campaigns":true,"documents":true,"brokerage":false,"serviceDesk":false}'),
  -- Growth: 500 minutes included, then ₹7 a minute.
  ('GROWTH', 999900, 9999000, 10, 69900,
   '{"AI_TURNS":10000,"VOICE_MINUTES":500,"DOCUMENT_PAGES":5000,"CAMPAIGN_SENDS":30000}',
   '{"AI_TURNS":150,"VOICE_MINUTES":700,"DOCUMENT_PAGES":250,"CAMPAIGN_SENDS":40}',
   '{"voice":true,"campaigns":true,"documents":true,"brokerage":true,"serviceDesk":false}'),
  -- Enterprise (from): 3,000 minutes included, then ₹6 a minute.
  ('ENTERPRISE', 2999900, 29999000, 30, 59900,
   '{"AI_TURNS":50000,"VOICE_MINUTES":3000,"DOCUMENT_PAGES":25000,"CAMPAIGN_SENDS":150000}',
   '{"AI_TURNS":100,"VOICE_MINUTES":600,"DOCUMENT_PAGES":200,"CAMPAIGN_SENDS":30}',
   '{"voice":true,"campaigns":true,"documents":true,"brokerage":true,"serviceDesk":true}')
) AS v(code, monthly, yearly, seats, extra_seat, allowances, overage, features)
JOIN billing_plans p ON p.code = v.code AND p.version = 1;
