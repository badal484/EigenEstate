-- 4.5 BHK (5 bedrooms, or 4 and a studio, with 4 toilets) is its own configuration (ADR 0077);
-- before, it could only be saved as 5+ BHK.
ALTER TYPE "UnitType" ADD VALUE IF NOT EXISTS 'BHK4_5' BEFORE 'BHK5_PLUS';
