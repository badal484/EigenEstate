import { describe, expect, it } from "vitest";
import {
  advancePlaybookStage,
  detectObjection,
  goalForCall,
  loadObjections,
  loadPlaybookText,
  scoreCallQuality,
} from "../src/index.ts";

describe("voice playbook & objections", () => {
  it("maps call directions and campaign goals to playbooks", () => {
    expect(goalForCall({ direction: "INBOUND" })).toBe("inbound_enquiry");
    expect(goalForCall({ direction: "OUTBOUND", campaignGoal: "PAYMENT_REMINDER" })).toBe(
      "payment_reminder",
    );
    expect(goalForCall({ direction: "INBOUND", hasOpenServiceRequest: true })).toBe(
      "buyer_service",
    );
    expect(loadPlaybookText("inbound_enquiry")).toContain("Inbound Enquiry Playbook");
  });

  it("loads complete English & Hindi objections and drafted regional ones", () => {
    const en = loadObjections("en");
    const hi = loadObjections("hi");
    const ta = loadObjections("ta");
    expect(en.status).toBe("complete");
    expect(hi.status).toBe("complete");
    expect(ta.status).toBe("needs-review");
    expect(en.objections.price_high).toBeTruthy();
    expect(hi.objections.send_whatsapp).toBeTruthy();
  });

  it("detects objections and advances playbook stages without looping", () => {
    expect(detectObjection("This seems too expensive for me")).toBe("price_high");
    expect(detectObjection("Are you a robot?")).toBe("is_robot");
    expect(
      advancePlaybookStage({
        currentStage: "opening",
        direction: "OUTBOUND",
        callerText: "Hello",
        toolsExecuted: [],
        hasNextStep: false,
      }),
    ).toBe("availability_check");
    expect(
      advancePlaybookStage({
        currentStage: "discovery",
        direction: "INBOUND",
        callerText: "Looking in Wakad around 80 lakh",
        toolsExecuted: ["search_properties"],
        hasNextStep: false,
      }),
    ).toBe("recommend");
  });
});

describe("post-call quality scoring", () => {
  it("scores a compliant well-structured call highly", () => {
    const res = scoreCallQuality({
      direction: "INBOUND",
      durationSeconds: 120,
      preferredLocale: "hi",
      languagesUsed: ["hi"],
      nextStep: "Site visit on Saturday at 11am",
      outcome: "VISIT_BOOKED",
      doNotAskAgain: ["budget"],
      turns: [
        {
          speaker: "AGENT",
          text: "नमस्ते, मैं एआई असिस्टेंट बोल रही हूँ।",
          locale: "hi",
          grounding: "NOT_NEEDED",
          totalMs: 420,
        },
        {
          speaker: "CALLER",
          text: "वाकड में 2 BHK देखना है।",
          locale: "hi",
          grounding: null,
          totalMs: null,
        },
        {
          speaker: "AGENT",
          text: "बिल्कुल, शनिवार सुबह ग्यारह बजे विज़िट बुक कर दी है।",
          locale: "hi",
          grounding: "PASSED",
          totalMs: 550,
        },
      ],
    });
    expect(res.score).toBeGreaterThanOrEqual(90);
    expect(res.needsCoaching).toBe(false);
  });

  it("flags calls that fail grounding or repeat already-known questions", () => {
    const res = scoreCallQuality({
      direction: "OUTBOUND",
      durationSeconds: 90,
      preferredLocale: "hi",
      languagesUsed: ["en"],
      nextStep: null,
      outcome: "OTHER",
      doNotAskAgain: ["budget", "location"],
      turns: [
        {
          speaker: "AGENT",
          text: "Hello, what is your budget and which location do you want?",
          locale: "en",
          grounding: "FAILED",
          totalMs: 1200,
        },
      ],
    });
    expect(res.score).toBeLessThan(70);
    expect(res.needsCoaching).toBe(true);
    expect(res.coachingNotes).toContain("grounding");
  });
});
