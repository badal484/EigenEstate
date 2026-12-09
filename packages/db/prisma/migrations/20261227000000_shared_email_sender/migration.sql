-- Shared email sender (ADR 0074): a company without its own email connection sends its service
-- emails to customers through Eigen Estate's sender, under the company's name, with replies going
-- to the company. A connection row like any other, so consent, quiet hours, records and the
-- company's ability to pause or remove it are unchanged.
ALTER TYPE "ConnectionProvider" ADD VALUE IF NOT EXISTS 'EIGEN';
