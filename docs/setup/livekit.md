# LiveKit (call rooms) setup

LiveKit runs the call rooms: one room per call, named after the call id. The room's metadata
holds **only** `{"callId": "..."}`; the voice agent fetches everything else from the API.

## Local (no account needed)

1. Install the LiveKit server: `brew install livekit` (or use Docker: `docker compose up livekit`).
2. `pnpm voice:livekit` starts it with `infra/livekit/livekit.native.yaml` (key `devkey`, local
   secret from `.env.example`; local only). It sends room webhooks to the API at
   `/api/v1/public/voice/webhooks/livekit` (signed, stored once, processed by the worker).
3. Copy the `LIVEKIT_*` lines from `.env.example` into `.env`.
4. `pnpm voice:download-files` once (turn detector and voice activity models), then
   `pnpm voice:dev` starts the voice worker (`apps/voice-agent`).
5. Open **Voice advisor → Talk to the advisor**, choose **Microphone**, and talk. Without a
   Sarvam key the agent runs with fake speech: type your lines in the box instead.

Without LiveKit at all, **text mode** still works (Talk to the advisor → Type): the API runs the
same call protocol over HTTP.

## Production (later; not deployed yet)

- Use LiveKit Cloud with the **India region** (required for Indian numbers, see Plivo) or
  self-host in Mumbai.
- Create an API key and secret in the LiveKit console; put them in the server's secrets, never in
  the repository.
- Create a **SIP inbound trunk** for Plivo numbers and a **dispatch rule** that sends calls to
  the agent named `LIVEKIT_AGENT_NAME` (default `eigen-voice`). Create a **SIP outbound trunk**
  to Plivo and set `LIVEKIT_SIP_OUTBOUND_TRUNK_ID` (needed for Call with AI and transfers).
- Add the webhook URL `https://<api>/api/v1/public/voice/webhooks/livekit` in the console.

Source: [LiveKit + Plivo quickstart](https://docs.livekit.io/telephony/start/providers/plivo/)
(checked 5 December 2026).
