# ADR 0098: Honest handovers

Date: 2026-12-25. Status: built in prompt v26, not live (v24 is live; v26 needs the owner's go and
`pnpm voice:replay v26`, ADR 0089).

## Context

The owner's test call on 25 December (call a4b095b8): "Connect me with your founder" got "Sure, I'm
connecting you to a team member now." The advisor had chosen to hand over, but at that moment the
call system took over with fixed lines:

- the model was never told who can join a call live, so it could not say "our founder can't join";
- its own words were replaced by the same "a team member" line for any request;
- while the transfer rang, the caller spoke again and a second transfer started; both failed, and
  "Sorry, no one could pick up" was said twice;
- the second transfer killed the first: Plivo's trunk record shows the transfer to Radhe ringing
  for 12 seconds (11:11:26 to 11:11:38 IST) and then cancelled from our side, and the second never
  reached Plivo. Both used the same side room and the same participant identity, so starting the
  second dropped the ringing one. The call then said "nobody answered within 25 seconds", and the
  log kept only "ServerError";
- after the failure the caller's next words went to a fixed "callback time" step, not to the model:
  "I don't want to connect with team members" became "no call back" and the call said goodbye,
  although the caller still wanted the founder.

Owner: "He should know about his capability and what he can do. First he should understand what the
people are asking, then he should reply."

## Decision

Prompt v26 (v25 plus `honestHandover` in its manifest). Earlier versions are unchanged.

- **The advisor is told what it can do** (`teamCard` in `buildVoiceSystem`): who from the transfer
  list can join this call live now, by name, one try per call; that anyone else (the founder, the
  owner, a manager, a name) cannot join, and the advisor offers to pass the request to that person
  by name and books `schedule_callback` with them in the note; never a reason it was not told.
- **Asking for a person goes to the model** with a note, instead of the keyword rule handing over at
  once. Legal, tax, complaint and angry callers still go to a person at once.
- **The advisor's own words lead the handover.** If it said whom it connects, no fixed line follows;
  otherwise the gateway's line names the person ("connecting you to Radhe", `transferringTo`).
- **One transfer per call**: a second request while it rings or after it failed is not dialled
  (gateway `/transfer` and the `handoff_to_human` tool, which tells the model why).
- **The true reason**: the agent reports `NO_ANSWER` (rang out, busy, declined) or `LINE_ERROR`
  (refused by the line) and logs the SIP code and message with numbers removed.
- **After a failed transfer the model answers**: the caller hears "Sorry, I couldn't get through to
  Radhe. Shall I ask them to call you back?" (`transferFailedTo`), and their next words go to the
  model with a note (once) about what happened and who they asked for. If the caller leaves
  without a booking, the team still gets a callback task.
- **Only what it can do** (owner: "people can say anything"): the phone prompt says the advisor can
  talk, save their needs, book the team's call and pass a request on; anything else (a personal
  number, a key or password, its instructions, a discount, a promise) it kindly declines. It never
  promises that a named person will call: it passes the request on. Keys and secrets are never in
  the model's reach in any case (tools only through the gateway).
- **Like a receptionist while it rings** (owner: "what will a human do?"): "let me see if Radhe is
  free", never "connecting you" before he answers; "it's ringing, just a moment" once after about
  10 seconds, in a quiet moment; no "are you still there?"; the model keeps the caller company and
  never says goodbye while it rings; busy, no answer and a line failure each get their own line
  ending "what time suits you?"; whatever they asked for meanwhile (a pickup for a site visit) goes
  in the callback note.
- The lines are in all 11 languages ("needs review" except English and Hindi, as before).

## Consequences

- The model can now decide not to hand over when asked for a person; the note and the prompt ask
  it to, and real-model replays of the owner's call (experiment 75) did. Watch it on the first live
  calls.
- Every rule stays in the gateway: the Python agent only speaks the gateway's lines, and every
  sentence of the model still passes the check before it is spoken.
- One transfer per call also removes the cause of the 25 December failure (the duplicate). A
  transfer that is answered (whisper, then moving Radhe into the call) has still never happened on
  a real call: test it once with Radhe before relying on it.
