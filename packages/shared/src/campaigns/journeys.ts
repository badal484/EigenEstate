import { z } from "zod";

/**
 * Automatic follow-up journeys (Prompt 7): a trigger, an ordered list of steps (conditions
 * branch into indented yes/no lists) and exit rules. Pure logic shared by the API, the worker
 * and the web builder.
 */

export const JOURNEY_TRIGGERS = [
  "LEAD_CAPTURED",
  "ENQUIRY_CREATED",
  "SITE_VISIT_COMPLETED",
  "SITE_VISIT_NO_SHOW",
  "SITE_VISIT_SCHEDULED",
  "BOOKING_CREATED",
  "PAYMENT_DUE",
  "DEADLINE_DUE",
  "NO_REPLY",
  "DEAL_STUCK",
] as const;
export type JourneyTrigger = (typeof JOURNEY_TRIGGERS)[number];

export const JOURNEY_EXITS = [
  "REPLIED",
  "DEAL_STAGE_CHANGED",
  "OPTED_OUT",
  "BOOKING_MADE",
  "PAYMENT_RECORDED",
  "DEADLINE_DONE",
] as const;
export type JourneyExit = (typeof JOURNEY_EXITS)[number];

export const CONDITION_CHECKS = [
  "REPLIED",
  "STAGE_IS",
  "CHANNEL_ALLOWED",
  "HAS_TAG",
  "REQUIREMENT_FILLED",
  "VISIT_DONE",
  "CALL_ANSWERED",
] as const;

export const VOICE_GOALS = [
  "FOLLOW_UP_ENQUIRY",
  "REENGAGE_ENQUIRY",
  "NEW_LAUNCH",
  "CONFIRM_SITE_VISIT",
  "VISIT_FEEDBACK",
  "PAYMENT_REMINDER",
] as const;
export type VoiceGoal = (typeof VOICE_GOALS)[number];
/** Marketing goals need marketing consent and a 140-series number. */
export const VOICE_GOAL_PURPOSE: Record<VoiceGoal, "MARKETING" | "SERVICE"> = {
  // The customer's own enquiry of the last few days: a service call about what they asked for.
  FOLLOW_UP_ENQUIRY: "SERVICE",
  REENGAGE_ENQUIRY: "MARKETING",
  NEW_LAUNCH: "MARKETING",
  CONFIRM_SITE_VISIT: "SERVICE",
  VISIT_FEEDBACK: "SERVICE",
  PAYMENT_REMINDER: "SERVICE",
};

const text = z.object({ en: z.string().trim().min(1).max(300) }).catchall(z.string().max(300));
const stepId = z.string().regex(/^[a-z0-9_-]{1,40}$/);

type Leaf =
  | { id: string; type: "WAIT"; minutes?: number; untilMinute?: number }
  | { id: string; type: "SEND_TEMPLATE"; templateKey: string; channels: string[] }
  | { id: string; type: "AI_CALL"; goal: VoiceGoal }
  | { id: string; type: "CREATE_TASK"; title: Record<string, string>; dueInDays: number }
  | { id: string; type: "ASSIGN"; userId: string | null }
  | { id: string; type: "TAG"; add: string | null; remove: string | null }
  | { id: string; type: "UPDATE_REQUIREMENT"; field: string; value: unknown }
  | { id: string; type: "NOTIFY_TEAM"; text: Record<string, string>; to: "OWNER" | "ADMINS" };
export type JourneyStep =
  | Leaf
  | {
      id: string;
      type: "CONDITION";
      check: (typeof CONDITION_CHECKS)[number];
      value: string | null;
      yes: JourneyStep[];
      no: JourneyStep[];
    };

export const journeyStepSchema: z.ZodType<JourneyStep> = z.lazy(() =>
  z.discriminatedUnion("type", [
    z
      .object({
        id: stepId,
        type: z.literal("WAIT"),
        minutes: z
          .number()
          .int()
          .min(1)
          .max(60 * 24 * 90)
          .optional(),
        untilMinute: z.number().int().min(0).max(1439).optional(),
      })
      .refine((s) => (s.minutes === undefined) !== (s.untilMinute === undefined)),
    z.object({
      id: stepId,
      type: z.literal("SEND_TEMPLATE"),
      templateKey: z.string().min(1).max(80),
      channels: z
        .array(z.enum(["WHATSAPP", "SMS", "EMAIL"]))
        .min(1)
        .max(3),
    }),
    z.object({ id: stepId, type: z.literal("AI_CALL"), goal: z.enum(VOICE_GOALS) }),
    z.object({
      id: stepId,
      type: z.literal("CREATE_TASK"),
      title: text,
      dueInDays: z.number().int().min(0).max(60),
    }),
    z.object({ id: stepId, type: z.literal("ASSIGN"), userId: z.uuid().nullable() }),
    z.object({
      id: stepId,
      type: z.literal("TAG"),
      add: z.string().trim().min(1).max(40).nullable(),
      remove: z.string().trim().min(1).max(40).nullable(),
    }),
    z.object({
      id: stepId,
      type: z.literal("UPDATE_REQUIREMENT"),
      field: z.enum(["possession", "financing", "cities", "localities", "unitTypes"]),
      value: z.unknown(),
    }),
    z.object({
      id: stepId,
      type: z.literal("NOTIFY_TEAM"),
      text,
      to: z.enum(["OWNER", "ADMINS"]),
    }),
    z.object({
      id: stepId,
      type: z.literal("CONDITION"),
      check: z.enum(CONDITION_CHECKS),
      value: z.string().max(80).nullable(),
      yes: z.array(journeyStepSchema).max(20),
      no: z.array(journeyStepSchema).max(20),
    }),
  ]),
) as z.ZodType<JourneyStep>;

/** Every step with the list it sits in and its index (depth-first, in reading order). */
function locate(
  steps: JourneyStep[],
  id: string,
  parents: Array<{ list: JourneyStep[]; index: number }> = [],
): Array<{ list: JourneyStep[]; index: number }> | null {
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i]!;
    const here = [...parents, { list: steps, index: i }];
    if (s.id === id) return here;
    if (s.type === "CONDITION") {
      const inYes = locate(s.yes, id, here);
      if (inYes) return inYes;
      const inNo = locate(s.no, id, here);
      if (inNo) return inNo;
    }
  }
  return null;
}

export const firstStep = (steps: JourneyStep[]) => steps[0] ?? null;

/**
 * The step after `id`. For a condition, `branch` says which list to enter (an empty branch
 * continues after the condition). Null: the journey is finished.
 */
export function nextStep(
  steps: JourneyStep[],
  id: string,
  branch?: "yes" | "no",
): JourneyStep | null {
  const path = locate(steps, id);
  if (!path) return null;
  const current = path[path.length - 1]!;
  const step = current.list[current.index]!;
  if (step.type === "CONDITION" && branch) {
    const list = branch === "yes" ? step.yes : step.no;
    if (list.length) return list[0]!;
  }
  for (let level = path.length - 1; level >= 0; level--) {
    const { list, index } = path[level]!;
    if (index + 1 < list.length) return list[index + 1]!;
  }
  return null;
}

export const allSteps = (steps: JourneyStep[]): JourneyStep[] =>
  steps.flatMap((s) => (s.type === "CONDITION" ? [s, ...allSteps(s.yes), ...allSteps(s.no)] : [s]));

// ------------------------------------------------------------------ plain-language summary

type SummaryLocale = "en" | "hi";
const W: Record<SummaryLocale, Record<string, string>> = {
  en: {
    LEAD_CAPTURED: "When a new lead arrives",
    ENQUIRY_CREATED: "When a new enquiry is added",
    SITE_VISIT_SCHEDULED: "When a site visit is booked",
    SITE_VISIT_COMPLETED: "After a site visit is done",
    SITE_VISIT_NO_SHOW: "When a customer misses a site visit",
    BOOKING_CREATED: "When a booking is made",
    PAYMENT_DUE: "Before a payment is due",
    DEADLINE_DUE: "Before a buyer's deadline (TDS, registration, loan, possession, rent)",
    NO_REPLY: "When a customer has not replied",
    DEAL_STUCK: "When a deal is stuck in one stage",
    wait: "wait {n}",
    waitUntil: "wait until {t}",
    send: "send {template} on {channels}",
    call: "AI call ({goal})",
    task: "create a task for the owner",
    assign: "assign the contact",
    tagAdd: 'add tag "{tag}"',
    tagRemove: 'remove tag "{tag}"',
    requirement: "fill {field} if empty",
    notify: "notify the team",
    if: "if {check}",
    otherwise: "otherwise",
    then: "→",
    REPLIED: "they replied",
    "not:REPLIED": "no reply",
    STAGE_IS: "the deal is in {value}",
    CHANNEL_ALLOWED: "{value} is allowed",
    HAS_TAG: 'they have tag "{value}"',
    REQUIREMENT_FILLED: "the requirement is filled",
    VISIT_DONE: "the visit was done",
    CALL_ANSWERED: "the call was answered",
    "not:CALL_ANSWERED": "no answer",
    minutes: "{n} minutes",
    hours: "{n} hours",
    days: "{n} days",
    minute1: "1 minute",
    hour1: "1 hour",
    day1: "1 day",
    FOLLOW_UP_ENQUIRY: "follow up the enquiry",
    REENGAGE_ENQUIRY: "re-engage",
    NEW_LAUNCH: "new launch",
    CONFIRM_SITE_VISIT: "confirm the visit",
    VISIT_FEEDBACK: "feedback",
    PAYMENT_REMINDER: "payment reminder",
    end: "end",
  },
  hi: {
    LEAD_CAPTURED: "जब नई लीड आए",
    ENQUIRY_CREATED: "जब नई पूछताछ जुड़े",
    SITE_VISIT_SCHEDULED: "जब साइट विज़िट बुक हो",
    SITE_VISIT_COMPLETED: "साइट विज़िट होने के बाद",
    SITE_VISIT_NO_SHOW: "जब ग्राहक साइट विज़िट पर न आए",
    BOOKING_CREATED: "जब बुकिंग हो",
    PAYMENT_DUE: "भुगतान की तारीख से पहले",
    DEADLINE_DUE: "खरीदार की समय-सीमा से पहले (TDS, पंजीकरण, लोन, कब्ज़ा, किराया)",
    NO_REPLY: "जब ग्राहक ने जवाब न दिया हो",
    DEAL_STUCK: "जब डील एक ही चरण में अटकी हो",
    wait: "{n} रुकें",
    waitUntil: "{t} तक रुकें",
    send: "{channels} पर {template} भेजें",
    call: "AI कॉल ({goal})",
    task: "मालिक के लिए काम बनाएँ",
    assign: "संपर्क सौंपें",
    tagAdd: 'टैग "{tag}" जोड़ें',
    tagRemove: 'टैग "{tag}" हटाएँ',
    requirement: "{field} खाली हो तो भरें",
    notify: "टीम को सूचना दें",
    if: "अगर {check}",
    otherwise: "नहीं तो",
    then: "→",
    REPLIED: "जवाब आया",
    "not:REPLIED": "जवाब नहीं आया",
    STAGE_IS: "डील {value} में है",
    CHANNEL_ALLOWED: "{value} की अनुमति है",
    HAS_TAG: 'टैग "{value}" है',
    REQUIREMENT_FILLED: "ज़रूरत भरी है",
    VISIT_DONE: "विज़िट हो गई",
    CALL_ANSWERED: "कॉल उठाई गई",
    "not:CALL_ANSWERED": "कॉल नहीं उठी",
    minutes: "{n} मिनट",
    hours: "{n} घंटे",
    days: "{n} दिन",
    minute1: "1 मिनट",
    hour1: "1 घंटा",
    day1: "1 दिन",
    FOLLOW_UP_ENQUIRY: "पूछताछ का फ़ॉलो-अप",
    REENGAGE_ENQUIRY: "दोबारा जुड़ना",
    NEW_LAUNCH: "नया लॉन्च",
    CONFIRM_SITE_VISIT: "विज़िट की पुष्टि",
    VISIT_FEEDBACK: "फ़ीडबैक",
    PAYMENT_REMINDER: "भुगतान याद दिलाना",
    end: "समाप्त",
  },
};
const fillIn = (t: string, v: Record<string, string>) =>
  t.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? "");

export function durationText(minutes: number, locale: SummaryLocale): string {
  const w = W[locale];
  if (minutes % 1440 === 0)
    return minutes === 1440 ? w.day1! : fillIn(w.days!, { n: String(minutes / 1440) });
  if (minutes % 60 === 0)
    return minutes === 60 ? w.hour1! : fillIn(w.hours!, { n: String(minutes / 60) });
  return minutes === 1 ? w.minute1! : fillIn(w.minutes!, { n: String(minutes) });
}

const clock = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

function stepText(s: JourneyStep, locale: SummaryLocale, names: (key: string) => string): string {
  const w = W[locale];
  switch (s.type) {
    case "WAIT":
      return s.minutes !== undefined
        ? fillIn(w.wait!, { n: durationText(s.minutes, locale) })
        : fillIn(w.waitUntil!, { t: clock(s.untilMinute ?? 0) });
    case "SEND_TEMPLATE":
      return fillIn(w.send!, {
        template: names(s.templateKey),
        channels: s.channels.map(channelName).join("/"),
      });
    case "AI_CALL":
      return fillIn(w.call!, { goal: w[s.goal]! });
    case "CREATE_TASK":
      return w.task!;
    case "ASSIGN":
      return w.assign!;
    case "TAG":
      return [
        s.add ? fillIn(w.tagAdd!, { tag: s.add }) : "",
        s.remove ? fillIn(w.tagRemove!, { tag: s.remove }) : "",
      ]
        .filter(Boolean)
        .join(", ");
    case "UPDATE_REQUIREMENT":
      return fillIn(w.requirement!, { field: s.field });
    case "NOTIFY_TEAM":
      return w.notify!;
    case "CONDITION": {
      const yes = s.yes.map((x) => stepText(x, locale, names)).join(` ${w.then} `);
      const no = s.no.map((x) => stepText(x, locale, names)).join(` ${w.then} `);
      const positive = fillIn(w[s.check]!, { value: s.value ?? "" });
      const negative = w[`not:${s.check}`];
      // "if no reply, AI call" reads better than "if they replied: -, otherwise AI call".
      if (!yes && no && negative) return `${fillIn(w.if!, { check: negative })}, ${no}`;
      const parts = [`${fillIn(w.if!, { check: positive })}${yes ? `, ${yes}` : ""}`];
      if (no) parts.push(`${w.otherwise}, ${no}`);
      return parts.join("; ");
    }
  }
}

const channelName = (c: string) => ({ WHATSAPP: "WhatsApp", SMS: "SMS", EMAIL: "email" })[c] ?? c;

/** "When a new lead arrives: wait 5 minutes → send welcome on WhatsApp → if no reply, AI call" */
export function journeySummary(
  trigger: JourneyTrigger,
  steps: JourneyStep[],
  locale: SummaryLocale,
  templateName: (key: string) => string = (k) => k,
): string {
  const w = W[locale];
  const body = steps
    .map((s) => stepText(s, locale, templateName))
    .filter(Boolean)
    .join(` ${w.then} `);
  return `${w[trigger]}: ${body || w.end}`;
}
