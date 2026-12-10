-- The cities a company deals in (owner, 10 Dec: "if anyone asks where the properties are, tell
-- them PinClick only deals in Bengaluru"). A safe company setting the advisor reads in chat and
-- calls. The table already has row-level security and its grants; a new column needs neither.
ALTER TABLE "advisor_settings" ADD COLUMN "service_cities" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
