# Calling rules in India (voice advisor)

**Researched: 5 December 2026.** Rules change often: TRAI amended its calling regulations three
times in 2025-2026. **Every point marked ⚖️ must be checked with your lawyer before real calls.**
This page explains what the app enforces and why; it is not legal advice.

## What the app enforces (so nobody has to remember)

| Rule                                                                                                                                                                                                                 | Where it is enforced                                                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Before **any** AI call, `canContact(contact, CALL, purpose, now)`: call consent for that purpose, not withdrawn, not on our suppression list, inside quiet hours (09:00-21:00 India time), DND for promotional calls | API "Call with AI" and again in the worker right before dialling                                                  |
| Promotional calls only from a **140-series** number                                                                                                                                                                  | `ALLOWED_SERIES` in `@eigen/shared`, the API, the worker and a database check                                     |
| Service calls from a **1601-series** number (1600 for banks, insurers, government), or an ordinary number while the company's sector is not yet on 1601 ⚖️                                                           | same                                                                                                              |
| Outgoing AI calls only from numbers **declared to the telecom provider for automated (A2P) calls**                                                                                                                   | phone number setting "Declared to our telecom provider for automated (AI) calls"; API and worker refuse otherwise |
| The caller hears that this is an **AI assistant**, the company name, and (when recording) that the call **may be recorded**, in the first sentence                                                                   | built-in opening lines; a company's own opening line is used only if it contains all of these                     |
| "Don't call me again" in any supported language withdraws **call consent** for service and marketing at once and ends the call politely                                                                              | voice gateway (`detectDontCall`)                                                                                  |
| "Don't record" stops recording at once, for the rest of the call                                                                                                                                                     | voice gateway (`detectRecordingObjection`)                                                                        |
| Aadhaar, card numbers, PINs and passwords are cut off live, never stored in transcripts and never shown to the model                                                                                                 | Python agent (live) and voice gateway (stored text)                                                               |
| One AI call at a time per contact and 10 minutes between calls to the same person (a call that failed on our side before they answered does not count); no dialling lists or campaigns                               | API (`can-call` check and "Call with AI"), shown above the button with the time of the next allowed call          |
| Recordings are encrypted and deleted after the company's retention period (default 90 days)                                                                                                                          | worker retention job                                                                                              |

Promotional AI calls are **blocked today** in practice: the DND registry is "not configured"
(see `canContact`), so marketing calls are refused until a DND provider is connected.

## The regulations (with sources)

### TCCCPR 2018 and its amendments (TRAI)

- **Number series.** TRAI's press release of 12 February 2025 (TCCCPR amendment): the **140 series**
  stays for promotional calls, and a new **1600 series** is for service and transactional calls.
  Ordinary 10-digit numbers must not be used for telemarketing. [TRAI PR 11/2025][pr11]
- **1601 series.** TRAI direction of 10 August 2026: the **1601 series** is for service and
  transactional voice calls from entities **outside** banking, finance and government (which use
  1600), allocated in phases by sector. Numbers in it "shall [be used] exclusively for Service and
  Transactional Voice Calls"; never for promotional calls. [TRAI direction 10 Aug 2026][dir1601]
  A Phase-II extension to more sectors was announced on 27 November 2026 ⚖️ (check whether
  real estate is in it, and the migration deadline). [TRAI what's new][new]
- **Automated (A2P) calls, Third Amendment, 18 September 2026.** A2P calls are "voice calls
  initiated by an application, software system or automated platform without direct human
  dialing, including … robo-calls and pre-recorded/artificial voice". Every entity using them
  must **pre-declare** this to its telecom provider with the calling numbers; undeclared A2P
  calls are treated as unsolicited commercial communication (UCC). Calling-management apps may
  not blanket-block 140/1600/1601 numbers. Commencement is phased ⚖️. [Regulation 18 Sep 2026][reg3]
  [TRAI PR 119/2026][pr119]
- **Complaints.** Senders get action against them after a small number of customer complaints in
  a short window (sources say three unique complaints in 10 days, with the operator's own spam
  detection) ⚖️. Our one-call-at-a-time rule and consent checks keep the risk low.
- **Calling hours.** We allow AI calls only 09:00-21:00 India time (the app's quiet hours can only
  be narrower, never wider) ⚖️.

### Personal data (DPDP Act 2023 and Rules 2025)

- A call recording and a transcript are personal data. The DPDP Rules were notified in November
  2025; the notice and consent duties apply in phases (sources give 13 May 2027 for the core
  duties) ⚖️. [PIB, DPDP Rules 2025][dpdp]
- Our approach already follows them: the opening line is the notice (company, recording; since ADR 0070 it no longer
  announces the AI, which the advisor confirms whenever asked ⚖️);
  objections and withdrawals apply immediately; recordings are encrypted per company and deleted
  on schedule; the transcript holds no Aadhaar or card numbers.

### Your telecom provider (Plivo)

- Indian numbers need **KYC** and an Indian registered entity (certificate of incorporation,
  GST). Calls with Indian numbers must keep media in India: set the **LiveKit region to India**.
  [Plivo: calling in India][plivo-india] [Plivo: rent Indian numbers][plivo-rent]

## Checklist before the first real call ⚖️

1. Lawyer confirms: which series (1601, or an ordinary number for now) your company may use for
   service callbacks, and whether real estate is in a 1601 phase yet.
2. Declare the calling numbers to Plivo/the operator as **A2P (automated) calls**, then tick
   "Declared to our telecom provider for automated (AI) calls" on the number in Eigen Estate.
3. Make sure call consent is recorded for every contact you will call (the website form,
   WhatsApp or a signed form records it with evidence).
4. Listen to the opening line in each language you use (Voice settings → Play sample).
5. Keep promotional calls off until a DND provider is connected and a 140 number is approved.

[pr11]: https://trai.gov.in/sites/default/files/2025-02/PR_No.11of2025.pdf
[dir1601]: https://www.trai.gov.in/sites/default/files/2026-08/Direction_10082026.pdf
[new]: https://www.trai.gov.in/what-s-new
[reg3]: https://www.trai.gov.in/sites/default/files/2026-09/Regulation_18092026.pdf
[pr119]: https://www.trai.gov.in/sites/default/files/2026-09/PR_No119of2026.pdf
[dpdp]: https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/nov/doc20251117695301.pdf
[plivo-india]: https://plivo.com/docs/voice-agents/sip-trunking/deploy/calling-in-india
[plivo-rent]: https://plivo.com/docs/numbers/rent-india-numbers
