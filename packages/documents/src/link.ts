import { comparable, normalizePhone, standardDigits } from "@eigen/shared";
import type { TenantTx } from "@eigen/db";

/**
 * Linking a document to the right deal (Prompt 8), always inside the uploader's own record
 * scope (the caller passes a member transaction) and never across companies (row-level
 * security). It links automatically only when the arrival context (the deal page it was
 * uploaded on, the WhatsApp contact who sent it) agrees with what the document says;
 * otherwise the document waits in the Unassigned inbox with suggestions.
 */

export interface LinkContext {
  dealId?: string | null;
  contactId?: string | null;
  bookingId?: string | null;
  projectId?: string | null;
  listingId?: string | null;
  channelPartnerFirmId?: string | null;
}

export interface LinkSuggestion {
  dealId: string;
  score: number;
  reasons: string[];
}

export interface LinkDecision {
  links: LinkContext;
  linked: boolean;
  suggestions: LinkSuggestion[];
}

const DEVANAGARI: Record<string, string> = {
  अ: "a",
  आ: "a",
  इ: "i",
  ई: "i",
  उ: "u",
  ऊ: "u",
  ए: "e",
  ऐ: "ai",
  ओ: "o",
  औ: "au",
  क: "k",
  ख: "kh",
  ग: "g",
  घ: "gh",
  च: "ch",
  छ: "ch",
  ज: "j",
  झ: "jh",
  ट: "t",
  ठ: "th",
  ड: "d",
  ढ: "dh",
  ण: "n",
  त: "t",
  थ: "th",
  द: "d",
  ध: "dh",
  न: "n",
  प: "p",
  फ: "ph",
  ब: "b",
  भ: "bh",
  म: "m",
  य: "y",
  र: "r",
  ल: "l",
  व: "v",
  श: "sh",
  ष: "sh",
  स: "s",
  ह: "h",
  "ा": "a",
  "ि": "i",
  "ी": "i",
  "ु": "u",
  "ू": "u",
  "े": "e",
  "ै": "ai",
  "ो": "o",
  "ौ": "au",
  "ं": "n",
  "ँ": "n",
  ळ: "l",
  क़: "k",
  ज़: "z",
  फ़: "f",
  ड़: "d",
};

/** A rough consonant skeleton of a name, the same for "मीरा शाह" and "Meera Shah". */
export function nameSkeleton(name: string): string {
  let latin = "";
  for (const ch of name.normalize("NFC")) latin += DEVANAGARI[ch] ?? ch;
  return latin
    .toLowerCase()
    .replace(/w/g, "v")
    .replace(/ph/g, "f")
    .replace(/(sh|s)/g, "s")
    .replace(/[^a-z ]/g, "")
    .replace(/[aeiouh]/g, "")
    .replace(/(.)\1+/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** Do two names refer to the same person (transliteration-aware, all words of the shorter)? */
export function namesMatch(a: string, b: string): boolean {
  const sa = nameSkeleton(a)
    .split(" ")
    .filter((w) => w.length > 1);
  const sb = nameSkeleton(b)
    .split(" ")
    .filter((w) => w.length > 1);
  if (!sa.length || !sb.length) return false;
  const [short, long] = sa.length <= sb.length ? [sa, sb] : [sb, sa];
  return short.every((w) => long.includes(w));
}

/** Unit numbers that appear in a text ("Unit No: A-1204", "Flat 1204"). */
function mentionsUnit(text: string, unitNumber: string): boolean {
  const t = comparable(text).replace(/[\s-]/g, "");
  const u = comparable(unitNumber).replace(/[\s-]/g, "");
  return u.length >= 2 && t.includes(u);
}

/**
 * Candidate deals for a document's text, scored by unit, project RERA number, names and phone
 * numbers. Only deals the person may see are considered (row-level security does it).
 */
export async function suggestDeals(
  tx: TenantTx,
  text: string,
  limit = 5,
): Promise<LinkSuggestion[]> {
  const std = standardDigits(text);
  const deals = await tx.deal.findMany({
    where: { stage: { type: { not: "LOST" } } },
    take: 300,
    orderBy: { updatedAt: "desc" },
    select: { id: true, unitId: true, listingId: true },
  });
  if (!deals.length) return [];
  const unitIds = deals.map((d) => d.unitId).filter((x): x is string => Boolean(x));
  const units = await tx.unit.findMany({
    where: { id: { in: unitIds } },
    select: { id: true, unitNumber: true, project: { select: { reraNumber: true } } },
  });
  const unitById = new Map(units.map((u) => [u.id, u]));
  const links = await tx.dealContact.findMany({
    where: { dealId: { in: deals.map((d) => d.id) } },
    select: {
      dealId: true,
      contact: { select: { name: true, phones: { select: { e164: true } } } },
    },
  });
  const phonesInText = new Set(
    [...std.matchAll(/(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}/g)]
      .map((m) => normalizePhone(m[0]))
      .filter((p) => Boolean(p))
      .map(String),
  );
  const out: LinkSuggestion[] = [];
  for (const d of deals) {
    const reasons: string[] = [];
    let score = 0;
    const unit = d.unitId ? unitById.get(d.unitId) : null;
    if (unit && mentionsUnit(std, unit.unitNumber)) {
      score += 3;
      reasons.push("UNIT");
    }
    if (unit?.project.reraNumber && comparable(std).includes(comparable(unit.project.reraNumber))) {
      score += 2;
      reasons.push("RERA");
    }
    for (const l of links.filter((x) => x.dealId === d.id)) {
      const words = std
        .split(/\n/)
        .some((line) => namesMatch(line.split(":").pop() ?? line, l.contact.name));
      if (words && !reasons.includes("NAME")) {
        score += 2;
        reasons.push("NAME");
      }
      if (
        l.contact.phones.some((p) => phonesInText.has(String(p.e164))) &&
        !reasons.includes("PHONE")
      ) {
        score += 3;
        reasons.push("PHONE");
      }
    }
    if (score > 0) out.push({ dealId: d.id, score, reasons });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}

/**
 * Decides the links. With an arrival context, the document is linked to it unless its text
 * clearly points at a different deal; without one, it waits for a person (suggestions only).
 */
export async function decideLinks(
  tx: TenantTx,
  context: LinkContext,
  text: string,
): Promise<LinkDecision> {
  const suggestions = await suggestDeals(tx, text);
  if (context.dealId) {
    const top = suggestions[0];
    const contradicted =
      top &&
      top.dealId !== context.dealId &&
      top.score >= 5 &&
      !suggestions.some((s) => s.dealId === context.dealId);
    if (!contradicted) return { links: context, linked: true, suggestions: [] };
    return { links: { ...context, dealId: null }, linked: false, suggestions };
  }
  if (context.contactId) {
    // A WhatsApp sender: the contact is linked; the deal only when the text agrees with one of theirs.
    const theirs = await tx.dealContact.findMany({
      where: { contactId: context.contactId },
      select: { dealId: true },
    });
    const ids = new Set(theirs.map((t) => t.dealId));
    const agreeing = suggestions.filter((s) => ids.has(s.dealId));
    if (
      agreeing.length === 1 ||
      (ids.size === 1 && agreeing.length === 0 && suggestions.length === 0)
    ) {
      const dealId = agreeing[0]?.dealId ?? [...ids][0]!;
      return { links: { ...context, dealId }, linked: true, suggestions: [] };
    }
    return { links: context, linked: ids.size === 0, suggestions };
  }
  if (context.projectId || context.listingId || context.channelPartnerFirmId) {
    return { links: context, linked: true, suggestions };
  }
  return { links: context, linked: false, suggestions };
}
