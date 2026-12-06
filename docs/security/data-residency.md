# Data Residency & Sub-processors (India Compliance)

> **Owner action:** Confirm each sub-processor's signed Data Processing Agreement (DPA),
> zero-retention / no-training terms, and region settings before onboarding live customers.

## 1. Where Every Kind of Data Lives

| Data Category                                | Storage / Service                    | Region                                                      | Retention                                      | Encryption                            |
| -------------------------------------------- | ------------------------------------ | ----------------------------------------------------------- | ---------------------------------------------- | ------------------------------------- |
| Primary Database (CRM, Billing, Audit, Auth) | PostgreSQL 16 + pgvector (AWS RDS)   | **Mumbai (`ap-south-1`, India)**                            | Active + 8 yrs for invoices                    | AES-256 at rest + column DEK/KMS      |
| Uploaded Documents & Voice Recordings        | Amazon S3 (private bucket)           | **Mumbai (`ap-south-1`, India)**                            | Configurable (default 90d calls, 8y deal docs) | AES-256-GCM per-company DEK + S3 SSE  |
| Database & File Backups                      | RDS Snapshots + S3 Cross-Region Copy | **Mumbai (`ap-south-1`) + Hyderabad (`ap-south-2`, India)** | 14–35 days PITR + daily                        | AWS KMS (`ap-south-1` / `ap-south-2`) |
| Application, Audit & Security Logs           | S3 India Log Bucket                  | **Mumbai (`ap-south-1`, India)**                            | **180 days minimum** (CERT-In)                 | S3 SSE-KMS                            |

## 2. External AI, Speech, Messaging & Payment Providers

| Provider                    | Purpose                                                      | Processing Region             | Data Sent                                                               | Provider Data Terms & Owner Confirmation                                                                                           |
| --------------------------- | ------------------------------------------------------------ | ----------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **Anthropic (Claude)**      | AI advisor & document extraction                             | **Outside India (US/Global)** | Masked prompts/text only (Aadhaar/cards/phones masked before sending)   | Commercial API zero-data-retention / no-training by default. **Owner: confirm DPA & ZDR in Anthropic Console.**                    |
| **Voyage AI**               | Multilingual embeddings for knowledge search                 | **Outside India (US)**        | Public project/FAQ knowledge chunks (no buyer PII)                      | Commercial API no-training terms. **Owner: confirm DPA / data retention terms.**                                                   |
| **Sarvam AI**               | Speech-to-text, text-to-speech, Document AI OCR, translation | **India**                     | Audio / masked document scans (no Aadhaar/ID cards)                     | Document AI retains files ~8 days by default without explicit ZDR. **Owner: obtain signed zero-retention, no-training agreement.** |
| **LiveKit Cloud**           | Real-time WebRTC/SIP voice rooms                             | **India region (configured)** | Audio streams; room metadata holds only `callId`                        | **Owner: confirm India region pinning & DPA.**                                                                                     |
| **Plivo**                   | Indian telephony & DLT SMS                                   | **India**                     | Call audio, destination numbers, SMS text                               | **Owner: confirm India data residency & KYC/A2P.**                                                                                 |
| **Meta WhatsApp Cloud API** | WhatsApp Business messaging                                  | **Global (Meta Cloud)**       | Message text, buyer phone number                                        | **Owner: confirm Meta Business Terms & DPDP notice disclosure.**                                                                   |
| **Razorpay**                | Billing payment links & webhooks                             | **India**                     | Company billing contact, invoice amount (no cards/UPI on Eigen servers) | **Owner: confirm Razorpay Merchant Agreement.**                                                                                    |
