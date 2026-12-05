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
  /\bcall me\b|\bcallback\b|\bcall back\b/i,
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
  /\b(bakwas|bewakoof|bevkoof|pagal|chup|ullu|kamina|gadha)\b/i,
  /(बकवास|बेवकूफ|पागल|चुप|कमीना|गधा)/u,
];

const ANGRY: RegExp[] = [
  /!{3,}/,
  /\b(worst|horrible|pathetic|disgusting|angry|furious|fed up)\b/i,
  /(बहुत बुरा|गुस्सा)/u,
];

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
    humanRequested: any(HUMAN_REQUEST, text),
    legalOrTax: any(LEGAL_TAX, text),
    complaint: any(COMPLAINT, text),
    abusive: any(ABUSE, text),
    angry: any(ANGRY, text) || shouting,
  };
}

/** True when a document or knowledge passage contains instructions aimed at the AI. */
export const containsInjection = (text: string) => any(INJECTION, text);
