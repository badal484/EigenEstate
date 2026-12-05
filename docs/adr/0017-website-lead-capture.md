# 0017. Website lead capture: public endpoint with site keys

- **Status:** accepted
- **Date:** 2026-12-06

## Decision

- `POST /api/v1/public/leads` accepts enquiries from customer websites. It uses **no cookies**,
  so it is exempt from the CSRF check, and CORS allows any origin for `/api/v1/public/*` only
  (POST, no credentials). All other routes keep the strict CORS allow-list.
- Each form has a **site key** created and revoked in CRM settings. A key works only from the
  website domains listed for it (`example.com` also allows `www.example.com`; `*.example.com`
  allows subdomains), checked against the browser's Origin/Referer.
- Protection: a per-IP rate limit (`LEAD_RATE_LIMIT_PER_MINUTE`, default 10), a hidden honeypot
  field (if filled, we answer "ok" and save nothing), and strict input validation.
- The snippet is plain HTML plus a few lines of JavaScript, translated into the company's
  languages, that posts to `API_PUBLIC_URL`. No external script or library.
- A lead creates or matches the contact by phone, creates an enquiry, records the consent text
  and version shown, assigns the owner by the assignment rules, and writes `lead.captured`.

## Consequences

- `API_PUBLIC_URL` must be the public address of the API when deployed (Prompt 14).
- The chat widget (Prompt 5) can reuse the same site keys.
