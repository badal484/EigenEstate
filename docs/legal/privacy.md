# Privacy Notice: DRAFT (version 2026-12-04-draft)

> **DRAFT. NOT LEGAL ADVICE. NOT IN FORCE.** Placeholder written with the Digital Personal Data
> Protection Act, 2023 (DPDP) in mind. A lawyer must review it before launch. When the real text
> is ready, change `LEGAL_VERSIONS.privacy` in `packages/shared/src/legal.ts`.

**What we collect.** Your name, email address, language, company details, and security
information (sign-in times, approximate device and IP address) to keep your account safe.

**Why.** To run your account and your company's workspace, to keep it secure, and to send
service emails (confirmations, invitations, security alerts).

**Consent.** At sign-up we record which version of this notice and of the Terms you accepted,
and when.

**Where.** Data is stored in India once we deploy (AWS Mumbai region).

**Voice and AI processors (when AI calls or chat are used).**

- **Plivo** (telephony & Koyal text-to-speech): carries Indian PSTN/SIP call audio and speaks AI replies; media stays in India (`India South` SIP trunking).
- **LiveKit** (call rooms): routes real-time WebRTC/SIP audio in the `India South` region (room metadata holds only the call ID).
- **Sarvam AI** (speech-to-text & text-to-speech): India-hosted speech recognition and synthesis for call audio and advisor replies.
- **Google Gemini** (and **Anthropic Claude** when enabled): processes masked conversation text (never Aadhaar, card numbers, PINs, or passwords) via paid API tiers, which **do not train models on our customer data**; check each provider's current API data-retention window (typically 0–30 days for abuse/safety logs, or zero-retention where configured).

**Your rights.** You can see and correct your profile, sign out of devices, and ask for a copy
or deletion of data. Company owners and admins can request an export or deletion of the
company's data from **Settings → Data and privacy**; requests are logged and answered by our
team.

**Our staff.** Staff see your company's data only while your company has granted support
access, and every view is logged in your company's audit log.

**Contact.** A grievance officer and contact address will be named here before launch.
