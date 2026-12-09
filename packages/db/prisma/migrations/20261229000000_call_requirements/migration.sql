-- Requirement gathering on calls (ADR 0076).

-- Whether an enquiry's purpose (self use / investment / rent ...) was really said by someone.
-- Leads that arrive automatically (website, WhatsApp, calls, portals) get the default purpose
-- with this flag off, so the advisor asks "self use or investment?" instead of assuming.
ALTER TABLE enquiries ADD COLUMN purpose_confirmed BOOLEAN NOT NULL DEFAULT TRUE;
UPDATE enquiries
   SET purpose_confirmed = FALSE
 WHERE purpose = 'BUY_SELF_USE'
   AND source IN ('WEBSITE_FORM', 'WHATSAPP', 'CALL', 'PORTAL');

-- How the advisor addresses the customer: SIR, MAAM, or not known yet (NULL).
UPDATE contacts SET form_of_address = NULL
 WHERE form_of_address IS NOT NULL AND form_of_address NOT IN ('SIR', 'MAAM');
ALTER TABLE contacts
  ADD CONSTRAINT contacts_form_of_address_check
  CHECK (form_of_address IS NULL OR form_of_address IN ('SIR', 'MAAM'));
