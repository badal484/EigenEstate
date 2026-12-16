# Connect your WhatsApp Business number

This guide is for the company owner or administrator. It takes about an hour, plus Meta's
review time (usually a few hours to two days). You need a phone number that is **not**
already used in the WhatsApp or WhatsApp Business app.

> Until you connect, nothing is sent on WhatsApp. Messages that would have used WhatsApp show
> "Channel not connected" in the message log.

## 1. Create the Meta accounts

1. Go to <https://business.facebook.com> and create (or open) your **Meta Business account**
   with your company's legal name, address and website.
2. In **Business settings → Security centre**, start **business verification**. Keep your GST
   certificate or other company registration document ready.
3. Go to <https://developers.facebook.com>, choose **My apps → Create app → Business**, and
   add the **WhatsApp** product to the app.

## 2. Add your phone number

1. In the app, open **WhatsApp → API setup → Add phone number**.
2. Enter the display name customers will see (it must match your business name) and verify
   the number with the SMS or voice code.
3. Write down the **Phone number ID** and the **WhatsApp Business account ID** shown on that page.

## 3. Create a permanent access token

1. In **Business settings → Users → System users**, add a system user with the **Admin** role.
2. Choose **Assign assets**, give it your app and your WhatsApp account with full control.
3. Choose **Generate new token**, select your app, and tick `whatsapp_business_messaging` and
   `whatsapp_business_management`. Copy the token: Meta shows it only once.
4. In the app, open **App settings → Basic** and copy the **App secret**.

## 4. Connect it in Eigen Estate

1. Open **Messaging → Channels** and choose **Connect WhatsApp**.
2. Choose the provider **Meta WhatsApp Cloud API** and fill in: phone number ID, WhatsApp
   Business account ID, the phone number customers see, the access token, the app secret, and a
   **webhook verify token** (any long random phrase you make up; you will type it again in step 5).
3. Save. Keys are encrypted for your company; afterwards only their last 4 characters are shown.

## 5. Tell Meta where to send replies (webhook)

1. Copy the **Webhook address** shown on your WhatsApp channel card in Eigen Estate.
2. In the Meta app, open **WhatsApp → Configuration → Webhook → Edit**, paste the address, and
   type the same verify token as in step 4.
3. Under **Webhook fields**, subscribe to `messages` and `message_template_status_update`.

Customer replies now appear in **Messaging → Inbox**, and delivery and read ticks appear in the
message log.

## 6. Get your message templates approved

Outside a 24-hour window after the customer's last message, WhatsApp only allows texts that
Meta approved beforehand.

1. Open **Messaging → Message templates**. The starter templates (site visit confirmation,
   reminders, payment due, and others) are already there in English and Hindi.
2. Check each WhatsApp text, change it if you like, and choose **Submit to WhatsApp**.
3. Meta replies within minutes to two days. The status changes to **Approved** or **Rejected**
   (with Meta's reason) by itself.

Tips that avoid rejections: no offers in "Utility" templates (use the Marketing category), no
links shortened with URL shorteners, and every `{{variable}}` with text around it.

## Good to know

- **Costs:** Meta bills your own Meta account per template message, by category (in India about
  ₹0.86 for Marketing and ₹0.12 for Utility and Authentication, GST extra); replies inside the
  24-hour window are free. Eigen Estate does not add anything to Meta's charge. The message log
  shows an estimate per message.
- **Quality rating:** if many customers block or report your number, Meta lowers its quality
  and may limit sending. The channel card shows the current rating.
- **Opt-outs:** when a customer replies STOP (or बंद, बंद करो, रोको and similar words in Indian languages), marketing
  messages to them stop at once and they get one confirmation.
