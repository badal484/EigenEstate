# 0078. Qualify the lead, then a call from the team at the time the buyer chooses

Date: 2026-12-10. Status: accepted. Prompt version v6.

## Context

Until now the advisor's goal on a lead call was a site visit: after the requirement it offered
two visit slots and pushed once more if the buyer hesitated. The owner, a working property
advisor, wants to go step by step: first qualify leads well and hand them to the company, which
shares them among its agents; AI site visits come later. They also asked that the buyer, not
the AI, says when they are free.

Research (`reports/AI lead qualification before site visits.md`, kept out of git) supports it:

- Indian developers and big brokerages already split the work: a presales caller qualifies, a
  closing manager runs the visit. The advisor takes the presales seat (Anarock's AI does too).
- The risk is a new wait: speed-to-lead gains are lost if the human callback is late, so the
  callback needs a real time, a named person, a reminder and an alert when it is missed.
- A narrow "qualify and schedule" call is the strongest case for a TRAI service call; pitching
  makes it promotional. ⚖️ A lawyer still has to confirm the classification.
- 49% of Indians say they would answer business calls more often if they could schedule a
  callback (Truecaller, Kantar and TTBS survey, July 2026).

## Decision

- **Goal of a lead conversation (calls and chat):** the requirement in the sales team's order
  (ADR 0076), then "When are you free? Our team will call you." The buyer chooses; the advisor
  never suggests a time. It turns their words into a time from today's date, weekday and time
  (now in the context), repeats it back and books it with the new tool **`schedule_callback`**
  (India time, with the buyer's own words).
- **Rules in code, not only in the prompt:** between 09:00 and 21:00 India time (the calling
  window), at least 10 minutes ahead, at most 14 days ahead (`callbackTimeProblem`). A refused
  time comes back to the model, which asks for another.
- **Who calls:** the tool announces `callback.requested`; the worker (`crm.callback-schedule`)
  books one HIGH task with the exact time (`crm_tasks.due_at`) for the contact's owner, or the
  company's assignment rules' pick (project, language, city, round robin), or the first owner or
  admin. The advisor cannot see the team (its own RLS scope), so it does not assign. One open
  callback per contact: a new time moves it.
- **Handoff note:** the person is told at once, with one line of what the buyer wants
  (configuration, area, readiness, budget, purpose) and the buyer's words for the time.
- **Reminders and misses:** the minute tick reminds the person 10 minutes before, and tells
  them and the company's owners and admins when the callback is still open 30 minutes after
  (`crm_due_callback_alerts`, each once per time).
- **"Call me back" is no longer a request for a person now.** It used to force an immediate
  hand-over (transfer attempt); now the advisor books it. Asking for a person still hands over at
  once. Safety rule 7 says so in v6; every other safety rule is unchanged.
- **Site visits:** the advisor no longer offers or pushes them; it books one only when the buyer
  asks. The team arranges visits on their call.
- After a call with a booked callback, the after-call record does not add a second "tomorrow"
  task.

## Not in this step (later, measured on our own data)

Live (warm) transfer for hot leads, a hot/warm/cold score, extra questions (timeline, home
loan, who else decides) and AI-booked visits for hot leads. A callback is checked against the
calling window, not the company's narrower calling hours or holidays.

## Consequences

Companies see timed callback tasks for their agents with the handoff note, and owners/admins see
missed callbacks. The test calls (`evals/voice/callback.json`) and the worker test cover booking,
moving, the window, the reminder and the missed alert.
