import { isSupportedLocale } from "@eigen/shared";
import { fill, safeSetting, serviceCitiesLabel } from "../prompt/prompts.ts";
import { type loadSettings } from "../runtime/turn.ts";
import { workingHoursLabel } from "../runtime/hours.ts";
import { type CallBriefing, formatBriefingForPrompt } from "./briefing.ts";
import { campaignGoalBlock, type VoicePromptSet, voiceSystemFor } from "./index.ts";

/** The company name as it is said on a call: without a "(Demo)" marker. */
export function spokenCompanyName(name: string): string {
  return safeSetting(name, 120).replace(/\s*\(demo\)\s*$/i, "");
}

/**
 * The advisor's instructions for one call. The call start (voice gateway) and the replay tests
 * (ADR 0089) both build them here, so a replay hears what a real call of that prompt version
 * would have heard.
 */
export function buildVoiceSystem(input: {
  prompts: VoicePromptSet;
  propertyTalk: boolean;
  gender: string;
  names: { name: string; company: string };
  advisor: Awaited<ReturnType<typeof loadSettings>>;
  briefing: CallBriefing;
  /** Someone from the team can take a call now (else no handover, a call back is offered). */
  teamOnLine: boolean;
  /** v26+: who from the team can join this call live now (names from the transfer list). */
  liveTeam?: string[];
  /** Campaign and journey calls: why we are calling. */
  outBrief: { goal: string; context: string | null } | null;
}): string {
  const { prompts, advisor, names, outBrief } = input;
  return [
    voiceSystemFor(prompts, input.propertyTalk).replaceAll(
      "{{speakerGender}}",
      input.gender === "MALE"
        ? "a man: in Hindi always the male forms (रहा हूँ, करता हूँ, समझ गया, सकता हूँ)"
        : "a woman: in Hindi always the female forms (रही हूँ, करती हूँ, समझ गई, सकती हूँ)",
    ),
    fill(prompts.persona, {
      advisorName: names.name,
      companyName: names.company,
      tone: advisor.tone === "FORMAL" ? "formal and polite" : "warm and friendly",
      languages: advisor.languages.filter(isSupportedLocale).join(", "),
      workingHours: workingHoursLabel(advisor),
      humanReplyMinutes: String(advisor.humanReplyMinutes),
      topicsToAvoid: advisor.topicsToAvoid.map((t) => safeSetting(t, 60)).join("; ") || "none",
      serviceCities: serviceCitiesLabel(advisor.serviceCities),
      greeting: "(already said at the start of the call)",
    }),
    formatBriefingForPrompt(input.briefing),
    prompts.honestHandover
      ? teamCard(input.teamOnLine, input.liveTeam ?? [])
      : input.teamOnLine
        ? ""
        : "Nobody from the team can take a call right now. If they ask for a person, never say you are connecting or transferring them: say the team will call them back, ask when they are free and book it with schedule_callback.",
    outBrief ? (campaignGoalBlock(prompts, outBrief.goal, outBrief.context) ?? "") : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * v26+ (ADR 0098): what the advisor can do when someone asks for a person, so it never offers
 * "a team member" to a caller who asked for the founder (owner, 25 Dec call).
 */
export function teamCard(teamOnLine: boolean, liveTeam: string[]): string {
  const names = [...new Set(liveTeam.map((n) => safeSetting(n, 40)).filter(Boolean))].slice(0, 5);
  const nobodyElse =
    "Nobody else can join this call. If they ask for someone else (the founder, the owner, a manager, anyone by name), say honestly that person can't come on this call, and offer to pass their request on to that person by name (not \"someone from the team\"), never promise that they will call: ask when they are free and book schedule_callback, with who they want in the note. Never give a reason you were not told (busy, doesn't take calls).";
  if (!teamOnLine) {
    return `Team on this call: nobody from the team can join this call right now. Never say you are connecting or transferring them. If they ask for a person, anyone at all, say honestly nobody can come on the line now and offer to pass their request to that person by name so they call back: ask when they are free and book schedule_callback, with who they want in the note. Never give a reason you were not told.`;
  }
  const who = names.length ? names.join(" or ") : "someone from the team";
  return `Team on this call: only ${who} can join this call live (handoff_to_human rings them, one try per call). Before you hand over, say in your own words that you'll see if that person is free; never "connecting you" before they answer. ${nobodyElse} Anything they ask for that you can't do yourself (a pickup, a site visit, a document): say you'll note it for the team, and put it in the schedule_callback note.`;
}
