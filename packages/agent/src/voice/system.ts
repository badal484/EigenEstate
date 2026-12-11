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
    input.teamOnLine
      ? ""
      : "Nobody from the team can take a call right now. If they ask for a person, never say you are connecting or transferring them: say the team will call them back, ask when they are free and book it with schedule_callback.",
    outBrief ? (campaignGoalBlock(prompts, outBrief.goal, outBrief.context) ?? "") : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}
