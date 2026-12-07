# Legal rules used for deadlines (pending legal review)

Eigen Estate turns confirmed document facts into **deadlines and internal alerts**. It never gives
legal advice, never says a title is clear or a property is safe to buy, and never calculates
interest or penalties. Each rule below is stored in the `legal_rules` table (platform staff only)
with its source, version, effective dates and a **"pending legal review"** badge until a lawyer
signs it off.

**Researched on 5 December 2026** from public sources (links below). Several tax points come
from secondary tax websites only, not from the official notification; they are marked ⚠️ and must
be checked by a chartered accountant and a lawyer before go-live.

## Income-tax Act, 2025: new names from 1 April 2026

The Income-tax Act, 2025 replaced the Income-tax Act, 1961 from **1 April 2026**. Payments made
up to 31 March 2026 stay under the old names; payments from 1 April 2026 use the new ones. The
app stores both and shows the name in force on the payment date.

| What                                   | Old name (up to 31 March 2026) | New name (from 1 April 2026)                                | Confidence                                                 |
| -------------------------------------- | ------------------------------ | ----------------------------------------------------------- | ---------------------------------------------------------- |
| TDS on buying property (₹50 lakh+, 1%) | Section 194-IA (1961 Act)      | Section 393(1), Table serial 3(i) (2025 Act)                | ⚠️ several secondary sources agree; check the Act          |
| Buyer's challan-cum-statement          | Form 26QB                      | Form 141 (unified challan-cum-statement, property schedule) | ⚠️ several secondary sources agree; schedule letter varies |
| TDS certificate to the seller          | Form 16B                       | Form 132                                                    | ⚠️ one or two secondary sources; link to 16B inferred      |
| TDS on commission or brokerage (2%)    | Section 194H                   | Section 393(1), Table serial 1(ii)                          | ⚠️ secondary sources                                       |

Sources: [TaxGuru: Income Tax Act 2025, Form 141](https://taxguru.in/income-tax/major-update-income-tax-act-2025-introduction-form-141.html),
[TDSMan: section 393(1) / 194-IA](https://blog.tdsman.com/2026/05/tds-on-purchase-of-immovable-property-section-3931-194ia/),
[CAclubindia: Form 141 replaces 26QB](https://www.caclubindia.com/articles/tds-on-property-from-1st-april-2026-form-141-replaces-26qb-complete-guide-55023.asp),
[TaxCorp: from 26QB to Form 141](https://thetaxcorp.in/article/property-transaction-tds-compliance-from-form-26qb-to-form-141-under-section),
[Olambit: 194-IA now section 393](https://www.olambit.com/blog/tds-property-purchase-194ia-new-act-2025/),
[Shriya Properties: Form 141 due dates](https://shriyaproperties.com/blog/tds-on-property-purchase),
[Sunil K. Khanna and Co.: Fifth Amendment Rules 2026](https://caskk.com/income-tax-fifth-amendment-rules-2026-new-property-tds-rules/),
[Wikipedia: Income-tax Act, 2025](https://en.wikipedia.org/wiki/Income-tax_Act,_2025),
[TaxGarden: 194H / 393 guide](https://taxgarden.in/blog/tds-on-commission-brokerage-section-194h-393-guide-india).

## The rules

Each rule has a code, a version, the law and section (old and new names where they changed),
the states it applies to (all India unless listed), its parameters and its source.

### 1. `RERA_S13_ADVANCE_10PCT`: more than 10% paid without an agreement

- **Law:** Real Estate (Regulation and Development) Act, 2016, section 13(1).
- **What it says:** a promoter shall not accept more than **10% of the cost** of the apartment,
  plot or building as an advance or application fee without first entering into a written
  agreement for sale. Some sources add "and registered"; the Haryana RERA copy says "written".
  ⚖️ The lawyer should confirm whether registration is required in each state we sell in.
- **What the app does:** when recorded payments for a booking pass 10% of the price and there is
  no **confirmed** agreement for sale (and, if the company sets it, no registration), an
  **internal alert** and a task for the deal owner. Nothing is sent to the customer.
- **Parameter:** `thresholdPercent = 10`.
- **Sources:** [India Code: RERA Act PDF](https://www.indiacode.nic.in/bitstream/123456789/19012/1/reraact.pdf),
  [Haryana RERA: Act text](https://haryanarera.gov.in/admincontrol/acts),
  [Legislative Department: Act 16 of 2016](https://lddashboard.legislative.gov.in/sites/default/files/A2016-16_0.pdf).

### 2. `RERA_S19_INSTALMENTS`: each instalment is a deadline

- **Law:** RERA 2016, section 19(6) and 19(7) (the allottee pays as per the agreement; interest
  for delay at the prescribed rate).
- **What the app does:** each **confirmed** payment plan row becomes a deadline (audience
  BUYER, shown to the team; buyer reminders only if the company turns them on). A row tied to a
  stage ("on completion of the 5th slab") waits for that trigger and is never guessed. When a
  payment is overdue, the deadline shows the **agreement's own interest clause, quoted**. The
  app **never calculates interest**.
- **Source:** [India Code: RERA Act PDF](https://www.indiacode.nic.in/bitstream/123456789/19012/1/reraact.pdf).

### 3. `RERA_S18_POSSESSION`: possession date passed

- **Law:** RERA 2016, section 18 (return of amount and compensation if the promoter fails to give
  possession by the date in the agreement).
- **What the app does:** confirmed possession date **plus the confirmed grace period** passed and
  no possession recorded → an **internal flag** on the deal. It does not tell anyone what remedy
  applies.
- **Source:** [India Code: RERA Act PDF](https://www.indiacode.nic.in/bitstream/123456789/19012/1/reraact.pdf).

### 4. `REGISTRATION_S23_FOUR_MONTHS`: register within 4 months of execution

- **Law:** Registration Act, 1908, section 23 (a document other than a will must be presented
  for registration within **four months from the date of execution**); section 25 lets the
  Registrar accept a further delay of up to four months with a fine in limited cases.
- **What the app does:** a confirmed execution date → a registration deadline on the same day
  four calendar months later (31 October → 28 or 29 February: the last day of the month when the
  day does not exist). The section 25 extension is not used to move the deadline.
- **Parameter:** `months = 4`. ⚖️ States can amend the Registration Act; the lawyer should check
  each state.
- **Sources:** [FAO Faolex: Registration Act 1908](https://faolex.fao.org/docs/pdf/ind213460.pdf),
  judgments summarised on [Indian Kanoon](https://future.indiankanoon.org/doc/1236516/).

### 5. `TDS_PROPERTY_1PCT`: TDS on buying property of ₹50 lakh or more

- **Law:** Income-tax Act 1961 section 194-IA (payments up to 31 March 2026); Income-tax Act 2025
  section 393(1), Table serial 3(i) (payments from 1 April 2026). ⚠️
- **What it says:** when the consideration is ₹50 lakh or more, the buyer deducts **1%** from each
  payment and deposits it with the challan-cum-statement (Form 26QB, now Form 141) **within 30
  days from the end of the month** of the deduction; the TDS certificate to the seller (Form 16B,
  now Form 132) is due **15 days after** that due date.
- **What the app does:** for each recorded payment on a booking at or above the threshold, a
  deposit deadline (last day of the payment month + 30 days) and a certificate follow-up (+15
  days). A confirmed TDS challan closes the deposit deadline; a confirmed TDS certificate closes
  the follow-up. The rule version effective on the **payment date** decides the form names shown.
- **Parameters:** `thresholdMinor = 5000000_00` paise (₹50,00,000), `ratePercent = 1`,
  `depositDaysAfterMonthEnd = 30`, `certificateDaysAfterDue = 15`.
- **Sources:** see the Income-tax Act 2025 table above, and
  [Tax2win: Form 26QB due dates](https://tax2win.in/guide/form-26qb).

### 6. `LOAN_SANCTION_VALIDITY`: loan sanction expiry

- **Source of the date:** the confirmed validity date in a loan sanction letter (a contract term,
  not a law). Deadline on the validity end; a check warns when the next demand falls after it.

### 7. `RENT_TERMS`: rent lock-in, notice and renewal

- **Source of the dates:** confirmed fields of a rent agreement (contract terms, not a law):
  lock-in end, the last day to give notice (end date minus notice period), and the renewal or
  expiry date. ⚖️ State rent laws (for example the Model Tenancy Act where adopted) are not
  applied.

## GST and TDS on commission (brokerage tracker, shown as estimates)

- **GST on brokerage:** 18% (CGST 9% + SGST 9% within a state, IGST 18% between states), SAC 9972
  (real estate services on a fee or contract basis). The September 2025 GST changes left
  brokerage at 18%. ⚠️ Secondary sources:
  [ClearTax](https://cleartax.in/s/real-estate-services-gst-rates-sac-code-9972),
  [IndiaFilings](https://www.indiafilings.com/learn/gst-rate-real-estate-agents-real-estate-services),
  [Disytax (post GST 2.0)](https://disytax.com/gst-for-real-estate-agents/).
- **TDS on commission:** 2% (20% without PAN), above ₹20,000 a year per payee; section 194H up to
  31 March 2026, section 393(1) Table serial 1(ii) from 1 April 2026. ⚠️ Secondary sources:
  [Tax2win: 194H](https://tax2win.in/guide/section-194h-tds-on-commission-brokerage),
  [TaxGarden](https://taxgarden.in/blog/tds-on-commission-brokerage-section-194h-393-guide-india).
- The tracker shows them as **estimates**; the invoice and the accountant decide.

## GST on our own invoices (Prompt 9)

What Eigen Estate charges its customers. ⚠️ Pending a chartered accountant's review.

- **Service and rate:** software as a service, SAC 998315 (hosting and IT infrastructure
  provisioning services), GST 18%. Online information and database access (OIDAR, SAC 998431)
  is also 18%; the accountant confirms which code applies. ⚠️ Secondary sources:
  [ClearTax SAC list](https://cleartax.in/s/gst-rates-for-services),
  [IndiaFilings: SaaS GST](https://www.indiafilings.com/learn/gst-on-saas/).
- **Place of supply** (IGST Act section 12(2)): for a registered customer (B2B), the state in
  their GSTIN; otherwise the address on record; otherwise ours. Same state as us: CGST 9% + SGST
  9%; another state: IGST 18%. Source:
  [IGST Act, s.12](https://cbic-gst.gov.in/gst-acts.html).
- **Invoice contents** (CGST Rules, rule 46): our name, address and GSTIN; a serial number
  unique per financial year of at most 16 characters (letters, digits, "-" and "/"); date;
  customer name, address and GSTIN if registered; SAC; description; taxable value; rate and
  amount of each tax; place of supply with state; total in words. Our format is
  `EE/26-27/000001` (credit notes `CN/...`). Source:
  [CGST Rules, rule 46](https://cbic-gst.gov.in/gst-rules.html).
- **B2B and B2C**: a valid GSTIN (check character tested) makes the invoice B2B; e-invoicing
  (IRN) applies only above the turnover limit and is listed in `docs/later.md`.
- **Credit notes** (CGST Act section 34): issued against the original invoice with its number,
  never by changing the invoice; GST reduced in the same split.
- **Wallet top-ups**: we treat a top-up as an advance for our services and issue a tax invoice
  when it is paid (GST included in the amount paid). ⚠️ The accountant may prefer receipt
  vouchers (rule 50) and invoicing at use instead.
- **TDS deducted by customers**: a company paying our fees may deduct TDS (technical or
  professional services, section 194J up to 31 March 2026, section 393 of the Income-tax Act
  2025 after). We show the invoice total in full; recording deducted TDS and certificates is
  manual for now.
- **Upgrades in the middle of a period** (ADR 0067): a separate tax invoice on the day of the
  upgrade for the price difference × days left ÷ days in the period (rounded half up to a paisa),
  GST added on that line. Downgrades wait for the next invoice; nothing is refunded. ⚠️ The
  accountant confirms this treatment.
- **Financial year**: April to March, numbering restarts each year.

## Before go-live ⚖️

- A lawyer reviews every rule, its wording in English and Hindi, and the states it applies to,
  then platform staff tick "reviewed by a lawyer" (the badge disappears).
- A chartered accountant confirms the Income-tax Act 2025 names, forms and due dates, the
  GST and TDS rates on commission, and the GST rules for our own invoices.
- Re-check this page whenever the law changes: update the rule as a **new version** with its
  effective date (old events keep the old version).

---

## DPDP Act 2023 & Rules and CERT-In Directions (Prompt 11 — ⚖️ Pending lawyer review)

> **Status:** ⚖️ Researched from public government publications and legal summaries; must be
> reviewed and signed off by an Indian technology/privacy lawyer before go-live.

### 1. Digital Personal Data Protection (DPDP) Act, 2023 & Rules

- **Act:** Digital Personal Data Protection Act, 2023 (No. 22 of 2023, assented 11 August 2023).
- **Rules & phased commencement:** The DPDP Rules (notified in 2025/2026) establish phased
  commencement dates, with core data fiduciary obligations (notice, consent, data principal
  rights, breach reporting, reasonable security safeguards) taking full effect by **13 May 2027**
  (18 months from notification).
- **Notice & Consent (s. 5 & s. 6):** Clear, plain-language itemized notice before or at
  collection, in English or any Eighth Schedule language (we support 11 Indian languages), stating
  purpose and how to withdraw consent / complain to the Data Protection Board. Consent must be
  free, specific, informed, unconditional, and unambiguous, with easy withdrawal (`canContact()`
  enforces immediate withdrawal).
- **Data Fiduciary Duties (s. 8):**
  - Maintain reasonable security safeguards (forced RLS, envelope encryption, KMS, MFA, audits).
  - Notify the **Data Protection Board of India (DPB)** and **each affected Data Principal** in the
    event of a personal data breach without delay (preliminary report + detailed report within 72
    hours under the Rules).
  - Erase personal data when purpose is no longer served or consent is withdrawn, **unless
    retention is necessary for compliance with any law** (e.g., GST Act s. 36, Income-tax Act,
    RERA). Implemented in `erasePrincipalData` with explicit legal-retention blocks.
  - Publish business contact information of a **Grievance Officer / Data Protection Officer** and
    respond to data principal requests within the statutory window (tracked with `dueAt` in
    `data_principal_requests`).
- **Children's Data (s. 9):** Verifiable parental consent required for under-18s; no tracking or
  behavioural monitoring. Eigen Estate is B2B real-estate software for adult home-buyers and
  does not knowingly onboard minors. ⚖️ Lawyer to confirm age-gating wording in Terms/Privacy.
- **Sources:**
  - [MeitY DPDP Act 2023 PDF](https://www.meity.gov.in/writereaddata/files/Digital%20Personal%20Data%20Protection%20Act%202023.pdf)
  - [MeitY DPDP Rules](https://www.meity.gov.in/)

### 2. CERT-In Cyber Security Directions (28 April 2022, under s. 70B(6) IT Act 2000)

- **6-Hour Incident Reporting:** Reportable cyber security incidents (data breaches,
  unauthorized access, ransomware, DDoS, compromise of critical systems) must be reported to
  CERT-In (`incident@cert-in.org.in` / CERT-In portal) **within 6 hours** of noticing or being
  brought to notice of the incident.
- **180-Day Log Retention in India:** All ICT system logs (API, worker, auth, audit, proxy/WAF)
  must be enabled and retained securely **within Indian jurisdiction for a rolling period of 180
  days** (`LOG_RETENTION_DAYS=180`, shipped to S3 `ap-south-1` Mumbai).
- **Time Synchronisation:** All servers must synchronise clocks with **NTP** servers of NIC/NPL
  or accurate stratum-1/2 sources (`chrony` / AWS Time Sync Service in `ap-south-1`).
- **Point of Contact:** Designate a Point of Contact (PoC) to CERT-In for incident coordination.
- **Sources:**
  - [CERT-In Directions dated 28.04.2022 (PDF)](https://www.cert-in.org.in/PDF/CERT-In_Directions_70B_28.04.2022.pdf)
