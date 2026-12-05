-- A new enum value can only be used after the transaction that added it (PostgreSQL), so the
-- series rule is replaced in its own migration. Same rule as ALLOWED_SERIES in @eigen/shared.
ALTER TABLE phone_numbers DROP CONSTRAINT phone_numbers_series_check;
ALTER TABLE phone_numbers ADD CONSTRAINT phone_numbers_series_check CHECK (
  (purpose = 'OUTBOUND_PROMOTIONAL' AND series = 'SERIES_140')
  OR (purpose = 'OUTBOUND_SERVICE' AND series IN ('SERIES_1601', 'SERIES_1600', 'MOBILE', 'LANDLINE'))
  OR (purpose = 'INBOUND_ADVISOR' AND series IN ('MOBILE', 'LANDLINE', 'TOLL_FREE', 'SERIES_1601', 'SERIES_1600')));
