# Plivo (phone numbers and calls) setup

Plivo carries the phone calls between the Indian phone network and LiveKit. Read
[calling-rules-india.md](calling-rules-india.md) first.

## 1. Account and KYC

1. Create a Plivo account in the **India data region**. Indian numbers need **KYC**: an Indian
   registered company, certificate of incorporation and GST registration (check Plivo's current
   list). [Plivo: rent Indian numbers](https://plivo.com/docs/numbers/rent-india-numbers)
2. Rent the numbers you need:
   - an ordinary or toll-free number for **incoming** calls to the advisor;
   - for **callbacks**: a 1601-series number when your sector has been moved to it (1600 is only
     for banks, insurers and government), otherwise an ordinary number ⚖️;
   - **promotional** calls need a 140-series number (keep these off for now).
3. **Declare automated (A2P) calls** to Plivo with the numbers you will use for AI calls
   (TRAI, September 2026). Undeclared AI calls count as spam.

## 2. Connect Plivo to LiveKit

1. In Plivo, create an **inbound SIP trunk** pointing at your LiveKit SIP address, then set each
   advisor number's application to **SIP trunking** on that trunk.
2. Create an **outbound trunk** (credentials) and add it as LiveKit's outbound trunk.
3. Keep LiveKit in the **India region**; calls fail otherwise.
   [Plivo + LiveKit guide](https://plivo.com/docs/voice-agents/sip-trunking/integration-guides/livekit)
4. Optional: point Plivo's call status callback to
   `https://<api>/api/v1/public/voice/webhooks/plivo` (signature v3 is checked; unknown numbers
   are ignored).

## 3. In Eigen Estate

1. **Settings → Channels**: connect your Plivo account (keys are encrypted; only the last 4
   characters are ever shown). Or use the numbers Eigen Estate provides.
2. **Voice advisor → Phone numbers → Add a number**: number, purpose, series (the app refuses a
   series that does not fit the purpose), provider, and for outgoing numbers tick **Declared to
   our telecom provider for automated (AI) calls**.
3. **Settings → Advisor**: set **Voice calls** to "AI replies" to let the advisor answer calls.

Locally never use real Plivo keys: the seed adds **test numbers** (provider FAKE) and nothing
dials.
