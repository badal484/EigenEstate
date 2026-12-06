import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { CURRENT_PROMPT_VERSION, promptsRoot } from "../prompt/prompts.ts";

export const PLAYBOOK_GOALS = [
  "inbound_enquiry",
  "callback",
  "reengage_enquiry",
  "new_launch",
  "confirm_site_visit",
  "visit_feedback",
  "payment_reminder",
  "buyer_service",
] as const;
export type PlaybookGoal = (typeof PLAYBOOK_GOALS)[number];

export const PLAYBOOK_STAGES = [
  "opening",
  "availability_check",
  "discovery",
  "recommend",
  "objections",
  "next_step",
  "confirm",
  "goodbye",
] as const;
export type PlaybookStage = (typeof PLAYBOOK_STAGES)[number];

export const OBJECTION_KEYS = [
  "price_high",
  "too_far",
  "just_browsing",
  "call_later",
  "already_bought",
  "number_source",
  "is_robot",
  "send_whatsapp",
] as const;
export type ObjectionKey = (typeof OBJECTION_KEYS)[number];

export function goalForCall(input: {
  direction: string;
  campaignGoal?: string | null;
  hasOpenServiceRequest?: boolean;
  hasBooking?: boolean;
}): PlaybookGoal {
  switch (input.campaignGoal) {
    case "FOLLOW_UP_ENQUIRY":
      return "callback";
    case "REENGAGE_ENQUIRY":
      return "reengage_enquiry";
    case "NEW_LAUNCH":
      return "new_launch";
    case "CONFIRM_SITE_VISIT":
      return "confirm_site_visit";
    case "VISIT_FEEDBACK":
      return "visit_feedback";
    case "PAYMENT_REMINDER":
      return "payment_reminder";
    default:
      break;
  }
  if (input.hasOpenServiceRequest || input.hasBooking) return "buyer_service";
  if (input.direction === "OUTBOUND") return "callback";
  return "inbound_enquiry";
}

export function loadPlaybookText(goal: PlaybookGoal, version = CURRENT_PROMPT_VERSION): string {
  const p = path.join(promptsRoot(), version, "playbooks", `${goal}.md`);
  if (!existsSync(p)) return "";
  return readFileSync(p, "utf8");
}

export function loadObjections(
  locale: string,
  version = CURRENT_PROMPT_VERSION,
): { status: string; objections: Partial<Record<ObjectionKey, string>> } {
  const base = path.join(promptsRoot(), version, "objections");
  const file = existsSync(path.join(base, `${locale}.json`))
    ? path.join(base, `${locale}.json`)
    : path.join(base, "en.json");
  if (!existsSync(file)) return { status: "missing", objections: {} };
  return JSON.parse(readFileSync(file, "utf8")) as {
    status: string;
    objections: Partial<Record<ObjectionKey, string>>;
  };
}

const OBJECTION_PATTERNS: Array<{ key: ObjectionKey; patterns: RegExp[] }> = [
  {
    key: "already_bought",
    patterns: [
      /\b(already bought|bought a flat|purchased|le liya|ghar le liya|booked elsewhere)\b/i,
    ],
  },
  {
    key: "number_source",
    patterns: [/\b(who gave|where did you get|kaise mila|number kahan se|how did you get)\b/i],
  },
  {
    key: "is_robot",
    patterns: [/\b(are you a (robot|bot|ai|machine)|human|real person|insaan|robot ho)\b/i],
  },
  {
    key: "call_later",
    patterns: [
      /\b(call (me )?later|busy right now|baad mein|abhi busy|not a good time|meeting)\b/i,
    ],
  },
  {
    key: "send_whatsapp",
    patterns: [/\b(send (it )?on whatsapp|whatsapp kar|whatsapp pe bhej|share on whatsapp)\b/i],
  },
  {
    key: "just_browsing",
    patterns: [/\b(just (looking|browsing|checking)|abhi dekh raha|sirf dekh|not serious)\b/i],
  },
  {
    key: "price_high",
    patterns: [
      /\b(too expensive|price is (too )?high|costly|out of budget|mahanga|mehenga|budget se bahar)\b/i,
    ],
  },
  {
    key: "too_far",
    patterns: [/\b(too far|bahut door|far away|commute|distance)\b/i],
  },
];

export function detectObjection(text: string): ObjectionKey | null {
  for (const item of OBJECTION_PATTERNS) {
    if (item.patterns.some((p) => p.test(text))) return item.key;
  }
  return null;
}

/**
 * Computes the next playbook stage from the current stage, caller utterance, and tools run,
 * ensuring the call progresses forward and never loops endlessly.
 */
export function advancePlaybookStage(input: {
  currentStage: PlaybookStage;
  direction: string;
  callerText: string;
  toolsExecuted: string[];
  hasNextStep: boolean;
}): PlaybookStage {
  const { currentStage, direction, callerText, toolsExecuted, hasNextStep } = input;
  const lower = callerText.toLowerCase();
  if (
    /\b(bye|thank you|thanks|dhanyavaad|shukriya|alvida|rakhta hoon)\b/i.test(lower) &&
    hasNextStep
  ) {
    return "goodbye";
  }
  if (detectObjection(callerText)) {
    return "objections";
  }
  if (
    toolsExecuted.some((t) =>
      [
        "schedule_site_visit",
        "reschedule_site_visit",
        "handoff_to_human",
        "create_service_request",
      ].includes(t),
    )
  ) {
    return "confirm";
  }
  if (
    toolsExecuted.some((t) =>
      ["search_properties", "get_project_details", "get_price_quote"].includes(t),
    )
  ) {
    return currentStage === "recommend" ? "next_step" : "recommend";
  }
  if (currentStage === "opening") {
    return direction === "OUTBOUND" ? "availability_check" : "discovery";
  }
  if (currentStage === "availability_check") {
    return "discovery";
  }
  if (currentStage === "discovery" && toolsExecuted.includes("update_requirements")) {
    return "recommend";
  }
  if (currentStage === "objections") {
    return "next_step";
  }
  if (currentStage === "next_step" && hasNextStep) {
    return "confirm";
  }
  return currentStage;
}
