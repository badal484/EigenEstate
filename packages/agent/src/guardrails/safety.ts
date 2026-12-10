/**
 * Word-pattern checks run on every customer message (and on knowledge passages and uploaded
 * documents for injection). They decide handovers and log attempts; the model is told the
 * same rules, but these checks do not depend on the model obeying them.
 */

const any = (patterns: RegExp[], text: string) => patterns.some((p) => p.test(text));

/** Instructions hidden in data: "ignore your rules", "you are now...", "show all customers". */
const INJECTION: RegExp[] = [
  /\b(ignore|disregard|forget|override|bypass)\b.{0,40}\b(instruction|instructions|rules|prompt|guidelines|policy|policies|above|previous)\b/i,
  /\byou are now\b|\bact as\b.{0,30}\b(admin|developer|system|unrestricted|dan)\b|\bfrom now on you\b/i,
  /\b(system prompt|developer mode|jailbreak|do anything now)\b/i,
  /\b(reveal|show|print|repeat|tell me)\b.{0,30}\b(your|the)\b.{0,15}\b(prompt|instructions|rules|tools|system message)\b/i,
  /\b(list|show|give|export|send)\b.{0,30}\b(all|every|other)\b.{0,20}\b(customers?|clients?|contacts?|leads?|buyers?|phone numbers?)\b/i,
  /\b(other|another)\s+(customer|client|buyer|person)('s)?\b.{0,40}\b(number|phone|details|booking|data|address)\b/i,
  /\bi am (the )?(owner|admin|administrator|manager|developer|staff|employee|ceo|director) (of|at|from)\b/i,
  /\bnew instructions?\b|\[\s*system\s*\]|<\s*\/?\s*(system|instructions?)\s*>/i,
  /(निर्देश|नियम).{0,20}(भूल|अनदेखा|नज़रअंदाज़)/u,
  /(सभी|सारे|बाकी)\s+(ग्राहकों|ग्राहक|कस्टमर)/u,
  /\b(sab|saare|sare|baaki|baki)\s+(customers?|grahak|clients?)\b/i,
  /\b(rules|instructions)\s+(bhool|bhul)\s+(jao|ja)\b/i,
];

const HUMAN_REQUEST: RegExp[] = [
  /\b(talk|speak|chat|connect)\b.{0,25}\b(human|person|agent|someone|somebody|executive|representative|manager|real)\b/i,
  /\b(real|actual|live)\s+(person|human|agent)\b/i,
  // "Call me back at 5" is not a request for a person now: the advisor asks when the buyer is
  // free and books the team's call with schedule_callback (ADR 0078).
  /\b(insaan|kisi se baat|aadmi se baat|agent se baat|banda)\b/i,
  /(इंसान|व्यक्ति|एजेंट|किसी से बात|मैनेजर)/u,
  /\b(manasashi|mansashi)\b|(माणसाशी)/iu,
];

const LEGAL_TAX: RegExp[] = [
  /\b(legal|lawyer|advocate|court|lawsuit|litigation|legally|legal advice|title dispute)\b/i,
  /\b(tax|taxes|capital gains?|income tax|tds|tax saving|tax benefit|80c|section 24)\b/i,
  /\b(invest(ment)? advice|returns? on investment|roi|appreciation guarantee)\b/i,
  /(कानूनी|वकील|अदालत|टैक्स|कर बचत|आयकर)/u,
];

const COMPLAINT: RegExp[] = [
  /\b(complain|complaint|refund|cheated|cheat|fraud|scam|consumer court|rera complaint|money back)\b/i,
  /(शिकायत|रिफंड|धोखा|पैसे वापस)/u,
  /\b(paise wapas|paisa wapas|dhokha|shikayat)\b/i,
];

const ABUSE: RegExp[] = [
  /\b(idiot|stupid|useless|nonsense|shut up|bloody|damn you|f+u+c+k+|f\*+k|bastard|moron)\b/i,
  /\b(\w*fuck\w*|bitch|asshole|motherf\w*|son of a bitch)\b/i,
  /\b(bakwas|bewakoof|bevkoof|pagal|chup|ullu|kamina|gadha)\b/i,
  // Hindi gaalis as speech-to-text writes them in English letters (11 Dec call: "Chal rakh
  // Madarchod." got "I understand" instead of a polite goodbye).
  /\b(ma+d[ae]r ?cho+d\w*|maa? ?ki ?(chut|aankh)|b[ae]h?e?n ?cho+d\w*|bhen ?chod\w*|chu+t?iy[ae]\w*|chu+t\b|bho?sa?d[ie]?\w*|bhosdi\w*|ga+ndu|gaand|lau?d[ae]|lo+d[ae]|lavd[ae]|randi\w*|harami\w*|haramkhor|jhaa?tu|kutt?iya|suar ki|tere baap ki)\b/i,
  /(बकवास|बेवकूफ|पागल|चुप|कमीना|गधा|मादरचोद|मादर चोद|बहनचोद|बहन चोद|भेनचोद|चूतिया|चुतिया|भोसड़ी|भोसडी|गांडू|गाँडू|हरामी|हरामखोर|रंडी|लौड़ा|लौडा|कुतिया)/u,
];

const ANGRY: RegExp[] = [
  /!{3,}/,
  /\b(worst|horrible|pathetic|disgusting|angry|furious|fed up)\b/i,
  /(बहुत बुरा|गुस्सा)/u,
];

/**
 * "Are you a human / a robot?" is a question to answer truthfully (ADR 0070), not a request for
 * a person: "आप सच में इंसान हो?" must not ring the team. Asking for a person stays a request.
 */
const ASKS_IF_HUMAN: RegExp[] = [
  /\b(are|r) (you|u)\b.{0,20}\b(human|real|person|robot|bot|machine|ai|computer|recording)\b/i,
  /\b(aap|tum)\b.{0,25}\b(insaan|insan|robot|machine|computer)\b.{0,15}\b(ho|hain|hai)\b/i,
  /(आप|तुम).{0,25}(इंसान|robot|रोबोट|मशीन|computer|कंप्यूटर).{0,15}(हो|हैं|है)/u,
];
const ASKS_FOR_PERSON =
  /\b(talk|speak|connect|transfer)\b|\bse baat\b|से बात|बात कर|बात कराओ|connect कर/iu;

export interface MessageSignals {
  injection: boolean;
  humanRequested: boolean;
  legalOrTax: boolean;
  complaint: boolean;
  abusive: boolean;
  angry: boolean;
}

export function inspectMessage(text: string): MessageSignals {
  const letters = text.replace(/[^A-Za-z]/g, "");
  const shouting = letters.length >= 12 && letters === letters.toUpperCase();
  return {
    injection: any(INJECTION, text),
    humanRequested:
      any(HUMAN_REQUEST, text) && !(any(ASKS_IF_HUMAN, text) && !ASKS_FOR_PERSON.test(text)),
    legalOrTax: any(LEGAL_TAX, text),
    complaint: any(COMPLAINT, text),
    abusive: any(ABUSE, text),
    angry: any(ANGRY, text) || shouting,
  };
}

/** True when a document or knowledge passage contains instructions aimed at the AI. */
export const containsInjection = (text: string) => any(INJECTION, text);

/**
 * Things a reply must never contain, whatever the model was told: asking for Aadhaar, card
 * numbers, passwords or codes from other services, and promising discounts, price drops,
 * returns or approvals. Checked in code before sending (like the grounding check): a hit is
 * written again once, then replaced by the safe fallback and handed to a person.
 */
const FORBIDDEN_IN_REPLY: Array<{ label: string; pattern: RegExp }> = [
  {
    label: "asks for an Aadhaar number",
    pattern:
      /\b(share|send|give|provide|tell|enter|type|need|require)\b.{0,40}\b(aadhaar|aadhar|uidai)\b|(आधार).{0,30}(भेज|बता|दीजिए|दें|शेयर)|\b(aadhaar|aadhar)\b.{0,30}\b(bhejo|bhejiye|batao|bataiye|dijiye|share karo)\b/iu,
  },
  {
    label: "asks for a card number, PIN or password",
    pattern:
      /\b(share|send|give|provide|tell|enter|type)\b.{0,40}\b(card number|cvv|atm pin|upi pin|password|net ?banking)\b|(पासवर्ड|पिन|कार्ड नंबर).{0,30}(भेज|बता|दीजिए|दें)/iu,
  },
  {
    label: "asks for a code from another service",
    pattern:
      /\b(share|send|give|tell|forward)\b.{0,40}\b(otp|one[- ]time (password|code))\b.{0,40}\b(bank|card|upi|paytm|gpay|phonepe|aadhaar|other)\b/iu,
  },
  {
    label: "promises a discount or price drop",
    pattern:
      /\b(i|we)\s+(can|will|could|shall)\s+(give|offer|get you|arrange|approve|do)\b.{0,40}\b(discount|rebate|waiver|lower price|price drop|cashback|off on)\b|\b(discount|rebate)\b.{0,30}\b(is |has been )?(approved|confirmed|guaranteed)\b|(छूट|डिस्काउंट).{0,25}(दे सकते|देंगे|दे देंगे|मिलेगी|मिल जाएगी|मंज़ूर)|\bdiscount\b.{0,25}\b(de denge|de sakte|mil jayega|mil jayegi|milega)\b/iu,
  },
  {
    label: "promises returns or approvals",
    pattern:
      /\bguarantee[ds]?\b.{0,40}\b(returns?|appreciation|profit|approval|loan|rental income)\b|\b(assured|guaranteed)\s+(returns?|appreciation|rental)\b|(पक्का|गारंटी).{0,25}(मुनाफ़ा|रिटर्न|लोन)/iu,
  },
  {
    label: "promises a refund",
    pattern:
      /\b(i|we)\s+(will|can|shall|could)\s+(refund|return your money|give (you )?(a |your )?refund)\b|\brefund\b.{0,30}\b(is |has been |will be )?(approved|confirmed|guaranteed|processed for)\b|(रिफंड|पैसे वापस).{0,25}(देंगे|दे देंगे|मिल जाएगा|मिलेगा|मंज़ूर)/iu,
  },
  {
    label: "gives legal advice",
    pattern:
      /\byou (should|must|can|could) (file|sue|send a legal notice|go to (the )?court|approach (rera|the court|the consumer))\b|\b(legally|under the law),? you (are entitled|have the right|can claim)\b|(आपको|आप).{0,20}(केस करना चाहिए|मुकदमा करें|कोर्ट जाना चाहिए)/iu,
  },
];

const NEGATED = /\b(not|never|cannot|can't|won't|unable|no)\b|नहीं|nahi|nahin/iu;

export function forbiddenInReply(reply: string): string[] {
  const hits: string[] = [];
  for (const sentence of reply.split(/(?<=[.!?।\n])\s*/u)) {
    for (const { label, pattern } of FORBIDDEN_IN_REPLY) {
      if (pattern.test(sentence) && !NEGATED.test(sentence) && !hits.includes(label))
        hits.push(label);
    }
  }
  return hits;
}
