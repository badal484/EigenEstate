-- Plan prices, version 3 (owner approved, 16 Dec 2026; costs and reasons in ADR 0094).
-- Target: about 60% profit even when a company uses its whole allowance and GST on foreign
-- provider bills cannot be claimed back. Measured costs (11-14 Dec, 654 answered calls): an AI
-- call minute about Rs 3.50 (Plivo, Sarvam, Gemini, LiveKit, server), Rs 4.25 with 18% GST and a
-- 3% card currency charge; an AI chat reply about Rs 4 on Claude Opus 5.5 (Rs 4.85).
-- Each plan gets the next free version; companies on an older version keep it until they
-- change plan, and older versions are no longer offered. Amounts are paise, GST extra.
UPDATE billing_plans SET is_public = false WHERE code IN ('STARTER', 'GROWTH', 'ENTERPRISE');

INSERT INTO billing_plans (code, version, name, monthly_price_minor, yearly_price_minor, included_seats,
                           extra_seat_minor, allowances, overage_rates, features, trial_days, is_public, sort_order,
                           support_targets)
SELECT v.code, (SELECT max(version) + 1 FROM billing_plans m WHERE m.code = v.code), p.name, v.monthly, v.yearly, v.seats, v.extra_seat, v.allowances::jsonb,
       v.overage::jsonb, v.features::jsonb, 0, true, p.sort_order, p.support_targets
FROM (VALUES
  -- Starter Rs 3,999: no minutes included; calls Rs 11 a minute, chat replies Rs 12 from the wallet.
  ('STARTER', 399900, 3999000, 3, 79900,
   '{"AI_TURNS":200,"VOICE_MINUTES":0,"DOCUMENT_PAGES":200,"CAMPAIGN_SENDS":1000}',
   '{"AI_TURNS":1200,"VOICE_MINUTES":1100,"DOCUMENT_PAGES":200,"CAMPAIGN_SENDS":40}',
   '{"voice":true,"campaigns":true,"documents":true,"brokerage":false,"serviceDesk":false}'),
  -- Growth Rs 14,999: 400 minutes included, then Rs 10 a minute; chat replies Rs 11 after 500.
  ('GROWTH', 1499900, 14999000, 10, 69900,
   '{"AI_TURNS":500,"VOICE_MINUTES":400,"DOCUMENT_PAGES":1000,"CAMPAIGN_SENDS":5000}',
   '{"AI_TURNS":1100,"VOICE_MINUTES":1000,"DOCUMENT_PAGES":200,"CAMPAIGN_SENDS":40}',
   '{"voice":true,"campaigns":true,"documents":true,"brokerage":true,"serviceDesk":false}'),
  -- Enterprise Rs 44,999 (from): 1,200 minutes included, then Rs 9 a minute (the floor for 60%).
  ('ENTERPRISE', 4499900, 44999000, 30, 59900,
   '{"AI_TURNS":1500,"VOICE_MINUTES":1200,"DOCUMENT_PAGES":3000,"CAMPAIGN_SENDS":15000}',
   '{"AI_TURNS":1000,"VOICE_MINUTES":900,"DOCUMENT_PAGES":200,"CAMPAIGN_SENDS":30}',
   '{"voice":true,"campaigns":true,"documents":true,"brokerage":true,"serviceDesk":true}')
) AS v(code, monthly, yearly, seats, extra_seat, allowances, overage, features)
JOIN billing_plans p ON p.code = v.code AND p.version = 1;
