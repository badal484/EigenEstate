-- "Leads we add are consented" (ADR 0072): a company setting, off by default. When on, every new
-- contact gets consent recorded automatically (append-only consent_records, as before); who
-- turned it on and when is kept as the company's confirmation. crm_settings already has RLS.
ALTER TABLE crm_settings
  ADD COLUMN consent_on_add BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN consent_on_add_by_user_id UUID,
  ADD COLUMN consent_on_add_at TIMESTAMPTZ(3);
