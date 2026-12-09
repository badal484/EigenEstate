import type { JourneyExit, JourneyStep, JourneyTrigger } from "./journeys.ts";

/**
 * The six starter journeys every company gets, turned OFF until someone turns them on.
 * Names and team texts are complete in English and Hindi; customer messages use the starter
 * templates (also complete in English and Hindi). Site visit reminders before a visit are
 * sent by the notification hub itself (Prompt 4), so the visit journey covers the no-show.
 */
export interface StarterJourney {
  key: string;
  name: { en: string; hi: string };
  trigger: JourneyTrigger;
  triggerConfig: { days?: number };
  purpose: "MARKETING" | "SERVICE";
  priority: number;
  steps: JourneyStep[];
  exitRules: JourneyExit[];
}

const DAY = 24 * 60;

export const STARTER_JOURNEYS: readonly StarterJourney[] = [
  {
    key: "new_lead_follow_up",
    name: { en: "New lead follow-up", hi: "नई लीड का फ़ॉलो-अप" },
    trigger: "LEAD_CAPTURED",
    triggerConfig: {},
    purpose: "SERVICE",
    priority: 80,
    steps: [
      { id: "wait_5m", type: "WAIT", minutes: 5 },
      {
        id: "welcome",
        type: "SEND_TEMPLATE",
        templateKey: "welcome",
        channels: ["WHATSAPP", "SMS", "EMAIL"],
      },
      { id: "wait_1d", type: "WAIT", minutes: DAY },
      {
        id: "replied",
        type: "CONDITION",
        check: "REPLIED",
        value: null,
        yes: [],
        no: [
          { id: "call", type: "AI_CALL", goal: "FOLLOW_UP_ENQUIRY" },
          {
            id: "answered",
            type: "CONDITION",
            check: "CALL_ANSWERED",
            value: null,
            yes: [],
            no: [
              {
                id: "task",
                type: "CREATE_TASK",
                title: { en: "Call this new lead", hi: "इस नई लीड को कॉल करें" },
                dueInDays: 0,
              },
            ],
          },
        ],
      },
    ],
    exitRules: ["REPLIED", "OPTED_OUT", "BOOKING_MADE"],
  },
  {
    key: "site_visit_no_show",
    name: { en: "Missed site visit recovery", hi: "छूटी साइट विज़िट की भरपाई" },
    trigger: "SITE_VISIT_NO_SHOW",
    triggerConfig: {},
    purpose: "SERVICE",
    priority: 70,
    steps: [
      { id: "wait_2h", type: "WAIT", minutes: 120 },
      {
        id: "missed",
        type: "SEND_TEMPLATE",
        templateKey: "visit_missed",
        channels: ["WHATSAPP", "SMS", "EMAIL"],
      },
      { id: "wait_1d", type: "WAIT", minutes: DAY },
      {
        id: "replied",
        type: "CONDITION",
        check: "REPLIED",
        value: null,
        yes: [],
        no: [
          { id: "call", type: "AI_CALL", goal: "CONFIRM_SITE_VISIT" },
          {
            id: "answered",
            type: "CONDITION",
            check: "CALL_ANSWERED",
            value: null,
            yes: [],
            no: [
              {
                id: "task",
                type: "CREATE_TASK",
                title: {
                  en: "Call to rebook the missed site visit",
                  hi: "छूटी साइट विज़िट दोबारा बुक करने के लिए कॉल करें",
                },
                dueInDays: 0,
              },
            ],
          },
        ],
      },
    ],
    exitRules: ["REPLIED", "OPTED_OUT", "BOOKING_MADE"],
  },
  {
    key: "visit_feedback",
    name: { en: "Feedback after a site visit", hi: "साइट विज़िट के बाद राय" },
    trigger: "SITE_VISIT_COMPLETED",
    triggerConfig: {},
    purpose: "SERVICE",
    priority: 60,
    steps: [
      { id: "wait_3h", type: "WAIT", minutes: 180 },
      {
        id: "feedback",
        type: "SEND_TEMPLATE",
        templateKey: "visit_feedback",
        channels: ["WHATSAPP", "SMS", "EMAIL"],
      },
      { id: "wait_2d", type: "WAIT", minutes: 2 * DAY },
      {
        id: "replied",
        type: "CONDITION",
        check: "REPLIED",
        value: null,
        yes: [],
        no: [
          { id: "call", type: "AI_CALL", goal: "VISIT_FEEDBACK" },
          {
            id: "notify",
            type: "NOTIFY_TEAM",
            text: {
              en: "Feedback call after the site visit is done",
              hi: "साइट विज़िट के बाद राय वाली कॉल हो गई",
            },
            to: "OWNER",
          },
        ],
      },
    ],
    exitRules: ["REPLIED", "OPTED_OUT", "BOOKING_MADE"],
  },
  {
    key: "old_enquiry_revival",
    name: { en: "Old enquiry revival", hi: "पुरानी पूछताछ फिर से जगाना" },
    trigger: "NO_REPLY",
    triggerConfig: { days: 30 },
    purpose: "MARKETING",
    priority: 20,
    steps: [
      {
        id: "follow_up",
        type: "SEND_TEMPLATE",
        templateKey: "general_follow_up",
        channels: ["WHATSAPP", "EMAIL"],
      },
      { id: "wait_3d", type: "WAIT", minutes: 3 * DAY },
      {
        id: "replied",
        type: "CONDITION",
        check: "REPLIED",
        value: null,
        yes: [],
        no: [
          { id: "call", type: "AI_CALL", goal: "REENGAGE_ENQUIRY" },
          {
            id: "answered",
            type: "CONDITION",
            check: "CALL_ANSWERED",
            value: null,
            yes: [{ id: "tag_revived", type: "TAG", add: "revived", remove: null }],
            no: [{ id: "tag_cold", type: "TAG", add: "cold", remove: null }],
          },
        ],
      },
    ],
    exitRules: ["REPLIED", "OPTED_OUT", "BOOKING_MADE", "DEAL_STAGE_CHANGED"],
  },
  {
    key: "payment_reminders",
    name: { en: "Payment reminders", hi: "भुगतान अनुस्मारक" },
    trigger: "PAYMENT_DUE",
    triggerConfig: { days: 7 },
    purpose: "SERVICE",
    priority: 90,
    steps: [
      {
        id: "due_7d",
        type: "SEND_TEMPLATE",
        templateKey: "payment_due_7d",
        channels: ["WHATSAPP", "SMS", "EMAIL"],
      },
      { id: "wait_4d", type: "WAIT", minutes: 4 * DAY },
      {
        id: "due_3d",
        type: "SEND_TEMPLATE",
        templateKey: "payment_due_3d",
        channels: ["WHATSAPP", "SMS", "EMAIL"],
      },
      { id: "wait_2d", type: "WAIT", minutes: 2 * DAY },
      {
        id: "due_1d",
        type: "SEND_TEMPLATE",
        templateKey: "payment_due_1d",
        channels: ["WHATSAPP", "SMS", "EMAIL"],
      },
      { id: "wait_1d", type: "WAIT", minutes: DAY },
      {
        id: "due_today",
        type: "SEND_TEMPLATE",
        templateKey: "payment_due_today",
        channels: ["WHATSAPP", "SMS", "EMAIL"],
      },
      { id: "wait_after", type: "WAIT", minutes: DAY },
      {
        id: "task",
        type: "CREATE_TASK",
        title: {
          en: "Payment due date passed: check the receipt",
          hi: "भुगतान की तारीख निकल गई: रसीद जाँचें",
        },
        dueInDays: 0,
      },
    ],
    exitRules: ["PAYMENT_RECORDED"],
  },
  {
    // ADR 0073: the buyer's own deadlines other than instalments. Email only for now; add
    // WHATSAPP to the channels once the four deadline_due_* templates are approved by Meta.
    key: "deadline_reminders",
    name: { en: "Buyer deadline reminders", hi: "खरीदार की समय-सीमा अनुस्मारक" },
    trigger: "DEADLINE_DUE",
    triggerConfig: { days: 7 },
    purpose: "SERVICE",
    priority: 85,
    steps: [
      { id: "due_7d", type: "SEND_TEMPLATE", templateKey: "deadline_due_7d", channels: ["EMAIL"] },
      { id: "wait_4d", type: "WAIT", minutes: 4 * DAY },
      { id: "due_3d", type: "SEND_TEMPLATE", templateKey: "deadline_due_3d", channels: ["EMAIL"] },
      { id: "wait_2d", type: "WAIT", minutes: 2 * DAY },
      { id: "due_1d", type: "SEND_TEMPLATE", templateKey: "deadline_due_1d", channels: ["EMAIL"] },
      { id: "wait_1d", type: "WAIT", minutes: DAY },
      {
        id: "due_today",
        type: "SEND_TEMPLATE",
        templateKey: "deadline_due_today",
        channels: ["EMAIL"],
      },
      { id: "wait_after", type: "WAIT", minutes: DAY },
      {
        id: "task",
        type: "CREATE_TASK",
        title: {
          en: "Buyer's deadline passed: check it was done",
          hi: "खरीदार की समय-सीमा निकल गई: जाँचें कि काम हो गया",
        },
        dueInDays: 0,
      },
    ],
    exitRules: ["DEADLINE_DONE"],
  },
  {
    key: "stuck_deal_nudge",
    name: { en: "Stuck deal nudge (team only)", hi: "अटकी डील की याद (केवल टीम)" },
    trigger: "DEAL_STUCK",
    triggerConfig: { days: 14 },
    purpose: "SERVICE",
    priority: 10,
    steps: [
      {
        id: "notify",
        type: "NOTIFY_TEAM",
        text: { en: "This deal has not moved for 14 days", hi: "यह डील 14 दिनों से आगे नहीं बढ़ी" },
        to: "OWNER",
      },
      {
        id: "task",
        type: "CREATE_TASK",
        title: { en: "Move this stuck deal forward", hi: "इस अटकी डील को आगे बढ़ाएँ" },
        dueInDays: 1,
      },
    ],
    exitRules: ["DEAL_STAGE_CHANGED"],
  },
];
