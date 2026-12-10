# ADR 0081: Handling call-screening assistants on outbound AI calls

- **Status:** Accepted
- **Date:** 2026-12-10

## Context

Outbound AI calls increasingly hit automated call-screening assistants instead of a person or a traditional voicemail box:

- **Apple iPhone Call Screening** (iOS 26+, "Screen Unknown Callers" / "Ask Reason for Calling"): `"Hi, if you record your name and reason for calling, I'll see if this person is available."` followed by `"Please stay on the line"` or `"The person is not available"`. (Sources: vmhunter.com, retellai.com)
- **Google Pixel Call Screen**: `"Hi, the person you're calling is using a screening service from Google and will get a transcript of this call. Go ahead and say your name and why you're calling."` (Source: safina.ai)
- **Truecaller Assistant** (English, Hindi, Hinglish): `"Hi, I'm <name>'s assistant from Truecaller. May I know who's calling and why?"`, `"Please hold, I'm checking if they can take your call"`, `"They're busy right now, would you like to leave a message?"`, `"नमस्ते, आपने Truecaller के असिस्टेंट को कॉल किया है।"`, `"मैं [नाम] का असिस्टेंट हूँ। मैं देखता हूँ कि [नाम] उपलब्ध है या नहीं।"` (Sources: truecaller.com, newsbytesapp.com)
- **Samsung Bixby Text Call**: `"I'm using Bixby text call to convert your voice into text and respond to you. If you want to continue, say who you are and why you're calling."` (Source: samsung.com)

Previously, `detectVoicemail` did not match these assistants, so the advisor ran its normal opening and asked requirement questions to a bot, and then `SilenceTracker` prompted `"Hello? Are you still there?"` twice and hung up after ~30 seconds—often right before the customer picked up.

## Decision

1. **Detect separately from voicemail (`detectCallScreener`)**:
   - Narrow English, Hindi, and Hinglish patterns in `packages/agent/src/voice/index.ts` that match assistant/screening phrases without matching real-person look-alikes (`"Who's calling?"`, `"Kaun bol raha hai?"`, `"Why are you calling me?"`, `"I'm busy"`) or voicemail (`"leave a message after the beep"`).
   - Active only on the first few caller turns of `OUTBOUND` calls; `INBOUND` calls never enter hold mode.
2. **Introduce once, briefly, with no personal details (`screenerIntro` in `prompts/advisor/v13`)**:
   - Gateway returns action `SCREENED` with fixed phrase `screenerIntro` (all 11 languages): e.g. `"Hi, this is {{name}}, an AI assistant from {{company}}, calling about your property enquiry. I'll hold."`
   - Discloses it is an AI (ADR 0070) and never shares customer name, project, prices, or personal details (same privacy rule as "no voicemail details").
3. **Hold mode in `apps/voice-agent` (`VOICE_SCREEN_HOLD_S`, default 60 s, clamped 20–120 s)**:
   - Suppresses `"Are you still there?"` prompts and silence hang-ups while waiting for a person.
   - Further screener lines (`"Please stay on the line"`, `"Checking if they're available"`) return `HOLD` (silence, no model call).
   - `CallClock` continues counting during the hold so stuck calls still respect `maxCallMinutes`.
4. **Hand-off to normal opening or clean no-message end**:
   - When a real person speaks, the gateway exits hold mode and returns `action: "SAY"` with the call's normal opening, then continues the call normally.
   - If the screener reports the person is unavailable/busy (`detectScreenerUnavailable`) or the hold timer expires, the call ends as `NO_ANSWER` with `failureReason = "CALL_SCREENER"` and **no message left**.
   - Campaigns treat `CALL_SCREENER` as not reached (same retry rules as `NO_ANSWER`/`VOICEMAIL`; never touches consent).
