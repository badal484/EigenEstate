import type { Db } from "./client.ts";

/**
 * Look-ups used before anyone is signed in. Each turns a secret (email, hashed
 * cookie, hashed link) into ids through a narrow database function; everything
 * else is then read under the normal Row-Level Security policies.
 */

export async function lookupUserIdByEmail(db: Db, email: string): Promise<string | null> {
  const rows = await db.prisma.$queryRaw<Array<{ id: string | null }>>`
    SELECT auth_user_id_by_email(${email}) AS id`;
  return rows[0]?.id ?? null;
}

/** The account tied to a Google account id ("sub"), if any (ADR 0063). */
export async function lookupUserIdByGoogleSubject(db: Db, subject: string): Promise<string | null> {
  const rows = await db.prisma.$queryRaw<Array<{ id: string | null }>>`
    SELECT auth_user_id_by_google_subject(${subject}) AS id`;
  return rows[0]?.id ?? null;
}

export async function lookupSession(
  db: Db,
  tokenHash: string,
): Promise<{ sessionId: string; userId: string } | null> {
  const rows = await db.prisma.$queryRaw<Array<{ session_id: string; user_id: string }>>`
    SELECT * FROM auth_session_lookup(${tokenHash})`;
  const r = rows[0];
  return r ? { sessionId: r.session_id, userId: r.user_id } : null;
}

export async function lookupAuthToken(
  db: Db,
  tokenHash: string,
  purpose: "VERIFY_EMAIL" | "RESET_PASSWORD",
): Promise<{ tokenId: string; userId: string } | null> {
  const rows = await db.prisma.$queryRaw<Array<{ token_id: string; user_id: string }>>`
    SELECT * FROM auth_token_lookup(${tokenHash}, ${purpose})`;
  const r = rows[0];
  return r ? { tokenId: r.token_id, userId: r.user_id } : null;
}

export type InvitationStatus = "PENDING" | "EXPIRED" | "ACCEPTED" | "REVOKED" | "COMPANY_SUSPENDED";

export interface InvitationPreview {
  invitationId: string;
  organizationId: string;
  organizationName: string;
  email: string;
  role: string;
  status: InvitationStatus;
}

export async function lookupInvitation(
  db: Db,
  tokenHash: string,
): Promise<InvitationPreview | null> {
  const rows = await db.prisma.$queryRaw<
    Array<{
      invitation_id: string;
      organization_id: string;
      organization_name: string;
      email: string;
      role: string;
      status: InvitationStatus;
    }>
  >`SELECT * FROM invitation_lookup(${tokenHash})`;
  const r = rows[0];
  return r
    ? {
        invitationId: r.invitation_id,
        organizationId: r.organization_id,
        organizationName: r.organization_name,
        email: r.email,
        role: r.role,
        status: r.status,
      }
    : null;
}
