# DLT & WhatsApp Template Registration (11 Languages)

Before sending SMS or WhatsApp templates in the new languages (`mr`, `gu`, `ta`, `te`, `kn`, `bn`, `ml`, `pa`, `or`):

1. **WhatsApp (Meta Business Manager):**
   - Starter templates are created as `DRAFT` in `template_versions`.
   - Submit each language version for Meta approval under **Settings → Templates** before launching campaigns or journeys in that language.
2. **SMS (TRAI DLT Portal):**
   - Register each language's exact SMS text (with `{#var#}` placeholders matching `{{variable}}`) on your DLT portal (Jio, Airtel, Vilpower, BSNL) and enter the returned **DLT Template ID** in **Settings → Templates**.
   - Starter template keys requiring DLT registration per language:
     - `site_visit_confirm`
     - `site_visit_reminder_1d`
     - `site_visit_reminder_2h`
     - `service_request_received`
     - `service_request_update`
     - `payment_reminder`
     - `document_requested`
