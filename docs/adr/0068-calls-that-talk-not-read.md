# 0068. Calls that talk instead of read: prompt v3, rounded prices, one voice

- **Status:** Accepted
- **Date:** 2026-12-07
- **Changes:** the current advisor prompt version (now `v3`), the default English and Hindi call
  voices (ADR 0066), the returning-caller opening line, the voice grounding check for spoken
  numbers

## Context

After the v4 voices (ADR 0066), the owner still found calls "like reading, not talking", with
little power to convince. The transcripts of two real calls showed the cause was mostly the text
the advisor wrote, not the voice:

- Hindi was written like a document ("यह कीमत सांकेतिक है और अंतिम लागत पत्र पर निर्भर करती है").
- Hindi written in English letters ("Kya yeh baat karne ka theek samay hai") went to the English
  voice, because the voice follows the language the caller last spoke ("Hello").
- Every price came with the full legal note, and with the exact figure ("seventy-three lakh
  eight thousand rupees"), because the sentence check refused "around seventy-three lakh".
- Internal values were read aloud: "(buy_self_use)" in the opening, "Asha Realty (Demo)", unit
  codes such as "B-B-101".
- One sentence was said twice: the model repeated, after a lookup, the sentence it said before.
- The advisor gave a price and a brochure offer but never connected a fact to the caller's need
  or invited them to a visit.
- English and Hindi used different people (Neha and Ritu), so the voice changed person when the
  call changed language.

## Decisions

1. **Prompt v3** (`prompts/advisor/v3/`, now current). The safety rules, correction note,
   context block, chat system prompt and persona are word for word the same as v2 (a test
   checks this); only the call rules (`voice.md`) and the Hindi call phrases and fillers changed:
   - Hindi and Hinglish on calls are written in Devanagari, with the English words people use
     (BHK, price, site visit, cost sheet) kept in English letters; bookish Hindi words are
     listed as never to use.
   - Prices are said rounded to the nearest lakh with "around"; the exact figure only when
     asked, and always for payments that are due.
   - **The price note once per call.** Safety rule 2 ("prices are indicative") is unchanged and
     still applies: on a call it is met by saying it, briefly and in everyday words, the first
     time a price is given. Saying it with every price made the advisor sound like a notice.
     Chat is unchanged (every price carries the note).
   - Unit codes, ids, bracketed notes and stored labels are never read aloud.
   - A short "help them decide" section: understand why, connect at most two facts from tools to
     what the caller said, invite to a site visit with a choice, accept a "no" with a small
     offer. It repeats the existing limits: no praising localities, no returns, no discounts.
   - Hindi call phrases and fillers use everyday Hinglish. The "do not call again" and "do not
     share Aadhaar" lines keep their full wording, and the apology is unchanged (it was
     recorded into `assets/apology/*.wav`).
2. **Rounded spoken prices pass the check.** `digitizeSpoken` keeps the unit when a spoken number
   ends in lakh or crore ("seventy-three lakh" becomes "73 lakh", not "7300000"), so the sentence
   check allows the same rounding it already allowed for "73 lakh" written in digits (half a
   lakh). "Around seventy-four lakh" for a price of 73.08 lakh is still blocked.
3. **The script picks the voice.** The voice agent chooses the voice for each reply from the
   script it is written in (`locale_for_text`): Devanagari is read by the Hindi voice (or the
   Marathi one on a Marathi call), another Indian script by its language's voice. English
   letters keep the call's voice, so an "Okay" does not change the speaker.
4. **One person for English and Hindi.** The defaults are now `roopa_en_conversational` and
   `roopa_hi_conversational` (conversational, the same speaker). The previous defaults
   (`neha_en_customer`, `ritu_hi_customer_warm`) count as "the default" when saved, so companies
   that never chose a voice move to Roopa; a voice a company picked on purpose is kept.
5. **The opening for a returning caller** asks one question instead of two: the built-in
   opening without its final "How can I help you today?", then "Badal, you were looking for a 2
   BHK in Baner, right? Still looking?" (Hindi: "Badal जी, आप Baner में 2 BHK देख रहे थे ना?").
   Only English and Hindi have this line; other languages keep the normal opening instead of an
   English sentence. The enquiry purpose reaches the model as plain words ("to buy and live in").
   The spoken company name drops a "(Demo)" marker.
6. **A sentence is never said twice in one turn** (voice agent and text mode): after a lookup,
   a sentence already said in the turn is skipped. A sentence that failed the check is not
   counted as said.

## Not decided here

- **A larger model.** `gemini-3.5-flash-lite` at low effort still limits how persuasive and
  natural the advisor is. It stays the owner's choice (launch checklist).
- **A different speech engine.** Gemini text-to-speech (style instructions, faster first audio
  in a short test) was compared with samples but not wired in.

## Consequences

- Turns now record `v3@<hash>`. Going back is a one-line change of `CURRENT_PROMPT_VERSION`.
- Regional call phrases (other than English and Hindi) are still copied from v1 until native
  speakers review them.
