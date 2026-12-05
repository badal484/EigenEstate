-- TRAI (letter of 10 August 2026, Phase-II extension of 27 November 2026): the 1601 series is
-- for service and transactional calls from entities outside banking, finance and government;
-- the 1600 series stays for those regulated entities. TCCCPR Third Amendment (18 September
-- 2026): automated (A2P) calls must be declared to the telecom provider in advance, with the
-- calling numbers; undeclared ones count as unsolicited. See docs/setup/calling-rules-india.md.
ALTER TYPE "NumberSeries" ADD VALUE IF NOT EXISTS 'SERIES_1601';

-- When the company declared this number to its telecom provider for automated (AI) calls;
-- outgoing AI calls are refused from a number without it.
ALTER TABLE "phone_numbers" ADD COLUMN "a2p_declared_at" TIMESTAMPTZ(3);
