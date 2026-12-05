# Connect SMS (DLT registration and Plivo)

This guide is for the company owner or administrator. In India every business SMS must be
registered on a **DLT** (Distributed Ledger Technology) portal run by the telecom operators,
as TRAI requires. Registration takes a few days. Eigen Estate refuses to send any SMS whose text
does not match a registered template exactly, so registration must be done first.

## 1. Register your company on a DLT portal

1. Choose one operator portal (any one works for all operators), for example Jio
   (trueconnect.jio.com), Airtel (dltconnect.airtel.in) or Vodafone Idea (vilpower.in).
2. Register as a **Principal Entity** (that is your company). You need your PAN, GST
   certificate and a letter of authorisation on company letterhead. A small fee is charged.
3. After approval you receive a **DLT entity ID** (a long number). Write it down.

## 2. Register your sender header

1. On the portal, add a **header** (the sender name customers see), 6 letters for service
   messages, for example `ASHARE`.
2. Choose the type: **Transactional/Service** for messages about the customer's own enquiry,
   **Promotional** for offers.

## 3. Register your templates

1. In Eigen Estate open **Messaging → Message templates**, open a template, choose the SMS
   text, and press **Preview**. The preview shows the **text for DLT registration**, where each
   variable is written as `{#var#}`.
2. On the DLT portal, add a **content template** with exactly that text, the right content type
   (Service implicit for updates about their enquiry, Promotional for offers), and link it to
   your header.
3. After approval the portal shows a **DLT template ID**. Back in Eigen Estate, edit the SMS
   text and fill in the DLT template ID, the sender header, the content type and the registered
   text (copy it from the portal). The page says **Matches DLT** when everything agrees.
4. Press **Approve**. Only then can the template be sent by SMS.

Hindi SMS are allowed: register the Hindi text as its own template (it uses 70 characters per
SMS part instead of 160).

## 4. Create a Plivo account and connect it

1. Sign up at <https://www.plivo.com>, complete their India KYC, and add your DLT entity ID and
   headers in Plivo's console (**Messaging → India DLT**).
2. Copy your **Auth ID** and **Auth token** from the Plivo console overview.
3. In Eigen Estate open **Messaging → Channels → Connect SMS**, choose **Plivo**, and fill in
   the Auth ID, Auth token, DLT entity ID and default sender header.
4. Copy the **Webhook address** from the SMS channel card and set it as the message URL for
   delivery reports and incoming SMS in Plivo (on your number or application).

## Good to know

- **Quiet hours:** promotional SMS can only be sent between 10:00 and 21:00. Eigen Estate holds
  messages outside your company's quiet hours (never wider than 09:00 to 21:00) automatically.
- **DND:** customers on the national do-not-disturb registry cannot receive promotional SMS.
  Until a DND provider is connected, Eigen Estate blocks all marketing SMS to be safe.
- **Costs:** about ₹0.15 to ₹0.30 per SMS part, depending on your Plivo plan.
