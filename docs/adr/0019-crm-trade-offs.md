# 0019. Smaller CRM decisions

- **Status:** accepted
- **Date:** 2026-12-06

## Decisions

- **Requirements are versioned, never overwritten silently.** Every change to an enquiry's
  requirement is a new version with who or what changed it (USER, AI_ADVISOR, IMPORT). The AI
  advisor may only add values or create suggestions; a suggestion that conflicts with a value a
  person entered waits for the owner to accept or reject it (sync rule 4).
- **Matching is simple rules for now** (budget, type, BHK, locality, area), sorted by closeness.
  Smarter matching with pgvector comes in Prompt 8.
- **Aadhaar numbers are blocked** in every free-text field and note (a 12-digit Aadhaar-like
  number is refused with a clear message). ID documents are handled by Document Intelligence.
- **Site visit reminders go by email to staff only** (the host or owner), through the worker.
  Customer reminders wait for the notification hub (Prompt 4), so no module sends customer
  messages directly.
- **Attribution evidence and lead registrations are append-only**, so they can settle commission
  disputes later. The app role cannot update or delete them.
- **Lead protection** defaults to 60 days and hold time to 48 hours (company settings). A refused
  registration says only "cannot be registered right now", never who has the customer.
- **Home checklist:** each item has the prompt it becomes available in. "Add a project" is
  available from Prompt 3 and is ticked automatically when the company has a project.
- **A deal's unit is set from the enquiry's matches** (or by unit ID on the deal), so the deal
  form stays short.
- **External CRM sync** is only an interface with a "none" adapter (see docs/architecture.md).
- **Demo data** (`pnpm db:seed`) adds a fictional project, units, price list, payment plan,
  contacts with consent, enquiries, deals, a site visit, a task and a partner firm to both demo
  companies. Phones are in the fictional +91 90000 range, emails use example.com.
