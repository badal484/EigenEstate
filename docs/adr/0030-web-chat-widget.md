# 0030. The web chat widget is one small script in a Shadow DOM

- **Status:** accepted
- **Date:** 2026-12-05

## Decision

- A website adds **one script tag** with its site key. The script (`/widget/eigen-chat.js`) is
  built from TypeScript with no framework: **about 30 KB, 7 KB gzipped**, every language's
  widget texts included. A test keeps it under 40 KB.
- It renders inside a **Shadow DOM**, so the website's CSS cannot break it and it cannot break
  the website. It never uses `innerHTML` (no injected HTML).
- Site keys carry a list of allowed domains. Visitors get a signed anonymous token. Requests are
  rate-limited and protected by a honeypot field and a timing check. Uploads (JPG, PNG, PDF) are
  checked by their real file type (first bytes, not the name), limited to 5 MB and 5 per chat,
  and stored like other files. A virus scanner is left for production readiness (Prompt 14).
- The visitor accepts consent text whose version is stored as evidence. A phone number is linked
  to a contact only after a one-time code is verified (ADR 0031); otherwise a new contact and
  enquiry are created.
- Replies stream; there are quick replies, a language picker, "continue on WhatsApp" and an
  offline form outside working hours; keyboard and screen readers are supported.

## Consequences

- No React or other library is loaded on customers' websites.
