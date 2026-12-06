# Incident Response & Breach Notification Runbook

This runbook covers security incidents, data breaches, CERT-In 6-hour reporting, informing
affected customer companies, and Data Protection Board of India (DPB) notices.

---

## 1. The First Hour (T+0 to T+60 min)

1. **Declare & Contain (0–15 min)**
   - Acknowledge the alert and open an incident channel/ticket.
   - If outbound abuse is suspected: trigger the **Platform Emergency Stop** (`POST /api/v1/platform/outbound/emergency-stop`) immediately.
   - If a specific company or key is compromised: suspend the company (`POST /api/v1/platform/organizations/:id/suspend`) or revoke active sessions/tokens.
   - If a secret or master key is exposed: begin rotation per [Key Rotation Runbook](../security/key-rotation.md).
2. **Preserve Evidence (15–30 min)**
   - Do NOT wipe logs or restart containers before capturing state.
   - Snapshot affected database state, export relevant JSON logs (with `requestId` and `traceId`), and note exact UTC and IST timestamps.
3. **Assess Scope & Severity (30–60 min)**
   - Determine which systems, companies (`organizationId`), and personal data fields were accessed or exfiltrated.
   - Check if the incident is **CERT-In reportable** (unauthorized access, data breach, system compromise, DDoS, ransomware, API/cloud compromise).
   - Start the **6-hour CERT-In clock** from the moment the incident was first noticed.

---

## 2. CERT-In Report (Within 6 Hours)

Send to **`incident@cert-in.org.in`** (or via the CERT-In Incident Reporting portal) within **6 hours**:

```text
Subject: [URGENT] Cyber Security Incident Report - Eigen Estate - <IST Date/Time>

1. Organisation Name: Eigen Estate
2. Point of Contact (Name, Role, Phone, Email): <Owner / Security PoC>
3. Date & Time of Incident Detection (IST): <YYYY-MM-DD HH:MM IST>
4. Incident Type: <e.g., Unauthorised Access / Data Breach / Malware / DoS>
5. Affected Systems / Services: <e.g., API (ap-south-1), PostgreSQL, S3>
6. Brief Description & Impact: <What happened, whether personal data was affected>
7. Containment & Remediation Actions Taken: <Steps taken so far>
8. Indicators of Compromise (if any): <IPs, user-agents, hashes>
```

---

## 3. Data Protection Board of India (DPB) Notice (DPDP Act)

If personal data was breached:

1. Notify the DPB **without delay** with initial facts (nature of breach, data categories affected,
   approximate count of data principals, containment steps).
2. Follow up within **72 hours** (or statutory window) with full root cause, impact assessment, and
   remediation measures.

---

## 4. Company Breach Notification Template

Send to each affected customer company's **OWNER** and **ADMIN** (via email + in-app alert):

```text
Subject: Important Security Notice regarding your Eigen Estate account

Dear <Company Name> Team,

We are writing to inform you of a security incident detected on <Date and Time IST> that may
have affected data in your Eigen Estate workspace.

What happened:
<Plain-English summary of the incident and how it was contained.>

What data may have been affected:
<Specific categories, e.g., contact names, phone numbers, or specific documents; state clearly
what was NOT affected (e.g., encrypted secrets/passwords).>

What we have done:
- Contained the issue at <Time IST>
- Revoked affected credentials/sessions and rotated keys
- Reported the incident to CERT-In (and the Data Protection Board where required)

What you should do:
1. Review your Audit Log (Settings -> Audit log) for any unexpected activity.
2. Rotate any provider API keys if advised below: <Yes/No>.
3. If your buyers' personal data was affected, you may need to notify them under the DPDP Act;
   contact us at <support@eigenestate.example.com> for your full incident summary and export.

We sincerely apologise for this incident and will share a full post-incident report within 72 hours.

Regards,
Eigen Estate Security Team
```
