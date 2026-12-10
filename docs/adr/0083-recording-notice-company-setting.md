# ADR 0083: The recording notice is a company setting

Date: 2026-12-10. Status: accepted (owner decision), pending a lawyer's review ⚖️.

## Context

Recorded calls opened with "Just so you know, this call may be recorded." The owner wants calls
recorded but finds the line off-putting in the first seconds of a sales call ("that looks cheap",
10 Dec). The owner's reasoning: everyone the advisor calls has already given consent to be
contacted (the enquiry, or "Leads we add are consented", ADR 0072), so the line is not needed. Recording a caller's voice is processing personal data; India's DPDP Act 2023 expects
the person to be given notice, and some buyers will object to a recording they were not told
about. No lawyer has reviewed whether that consent, or a notice given outside the call
(enquiry form, privacy notice, a message), covers recording.

## Decision

- New voice setting `recording_notice` (on by default, `voice.manage`). Off: recorded calls open
  without the line (`openingNoRecording`, and the lead-call opening without `leadRecording`);
  recording itself still follows `recording_enabled`.
- Safeguards stay whatever the setting:
  - A caller who objects to recording stops it at once (`detectRecordingObjection`).
  - A caller who mentions recording gets the truth: the gateway adds `recordingTruthNote` to the
    model's message ("this call IS being recorded" or "is NOT"). The advisor never denies it.
- The settings page warns that recording without telling the caller is a legal risk and to ask
  a lawyer before turning the notice off. PinClick (the owner's company) has it off.

## Consequences

- The `CLAUDE.md` voice rule "keep the recording notice in the opening when recording" now reads
  "unless the company turned the notice off (ADR 0083)".
- The launch checklist asks for a lawyer's view, and if needed a recording notice in the enquiry
  form and privacy notice instead of in the call.
