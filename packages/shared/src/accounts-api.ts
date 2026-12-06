import { z } from "zod";
import {
  INDIAN_STATE_CODES,
  isPlausibleRera,
  isValidGstin,
  isValidPan,
  normalizeTaxId,
} from "./india.ts";
import { LOCALE_CODES } from "./locales.ts";
import { PASSWORD_MAX_LENGTH } from "./password.ts";
import { PERMISSIONS } from "./permissions.ts";
import {
  MEMBERSHIP_ROLES,
  MEMBERSHIP_STATUSES,
  ONBOARDING_CHECKLIST,
  ONBOARDING_STEPS,
  ORGANIZATION_STATUSES,
  ORGANIZATION_TYPES,
  PRIVACY_REQUEST_STATUSES,
  PRIVACY_REQUEST_TYPES,
} from "./roles.ts";

/**
 * Request and response shapes for accounts, companies and teams (API and web share them).
 * Text sent by people is trimmed; emails are lower-cased.
 */
export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());
export const localeSchema = z.enum(LOCALE_CODES);
export const roleSchema = z.enum(MEMBERSHIP_ROLES);
const passwordSchema = z.string().min(1).max(PASSWORD_MAX_LENGTH);
const nameSchema = z.string().trim().min(1).max(100);
/** One-time link secret from an email. */
export const linkTokenSchema = z.string().trim().min(20).max(200);
/** Six-digit app code, or a recovery code such as "K7M2-9QXA-P4TB". */
export const twoStepCodeSchema = z.string().trim().min(6).max(20);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

// ---------- sign-up and login ----------
export const signupBodySchema = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
  locale: localeSchema,
  acceptTerms: z.literal(true),
});
export type SignupBody = z.infer<typeof signupBodySchema>;

export const loginBodySchema = z.object({ email: emailSchema, password: passwordSchema });
export const emailBodySchema = z.object({ email: emailSchema });
export const tokenBodySchema = z.object({ token: linkTokenSchema });
export const resetPasswordBodySchema = z.object({
  token: linkTokenSchema,
  password: passwordSchema,
});
export const twoStepBodySchema = z.object({ code: twoStepCodeSchema });
export const changePasswordBodySchema = z.object({
  currentPassword: passwordSchema,
  newPassword: passwordSchema,
});
export const profileBodySchema = z
  .object({ name: nameSchema.optional(), locale: localeSchema.optional() })
  .refine((v) => v.name !== undefined || v.locale !== undefined, "Nothing to change");
export const passwordOrCodeSchema = z
  .object({ password: passwordSchema.optional(), code: twoStepCodeSchema.optional() })
  .refine((v) => v.password || v.code, "Give your password or a two-step code");

export const loginResultSchema = z.object({
  /** SIGNED_IN, or TWO_STEP_REQUIRED (enter a code next). */
  status: z.enum(["SIGNED_IN", "TWO_STEP_REQUIRED"]),
});

export const membershipSummarySchema = z.object({
  membershipId: z.uuid(),
  organizationId: z.uuid(),
  organizationName: z.string(),
  organizationStatus: z.enum(ORGANIZATION_STATUSES),
  role: roleSchema,
  status: z.enum(MEMBERSHIP_STATUSES),
});
export type MembershipSummary = z.infer<typeof membershipSummarySchema>;

export const sessionResponseSchema = z.object({
  user: z.object({
    id: z.uuid(),
    name: z.string(),
    email: z.string(),
    locale: localeSchema,
    emailVerified: z.boolean(),
    twoStepEnabled: z.boolean(),
    isPlatformAdmin: z.boolean(),
  }),
  /** True until the two-step code is entered after the password. */
  twoStepPending: z.boolean(),
  /** True if a rule requires two-step login and it is not set up yet. */
  twoStepSetupRequired: z.boolean(),
  memberships: z.array(membershipSummarySchema),
  activeOrganization: z
    .object({
      id: z.uuid(),
      name: z.string(),
      status: z.enum(ORGANIZATION_STATUSES),
      role: roleSchema,
      permissions: z.array(z.enum(PERMISSIONS)),
      onboardingStep: z.enum(ONBOARDING_STEPS),
      defaultLocale: localeSchema,
      hasLogo: z.boolean(),
      /** Set while Eigen Estate support may view the company (banner). */
      supportAccessUntil: z.iso.datetime().nullable(),
    })
    .nullable(),
});
export type SessionResponse = z.infer<typeof sessionResponseSchema>;

export const sessionListSchema = z.array(
  z.object({
    id: z.uuid(),
    current: z.boolean(),
    device: z.string(),
    ip: z.string().nullable(),
    createdAt: z.iso.datetime(),
    lastSeenAt: z.iso.datetime(),
  }),
);

export const twoStepSetupResponseSchema = z.object({
  secret: z.string(),
  otpauthUri: z.string(),
  qrSvg: z.string(),
});
export const recoveryCodesResponseSchema = z.object({ recoveryCodes: z.array(z.string()) });

// ---------- companies ----------
const taxId = (check: (v: string) => boolean, message: string) =>
  z
    .string()
    .trim()
    .max(30)
    .nullish()
    .transform((v) => (v ? normalizeTaxId(v) : null))
    .refine((v) => v === null || check(v), message);

export const companyProfileSchema = z.object({
  name: z.string().trim().min(2).max(120),
  type: z.enum(ORGANIZATION_TYPES),
  city: z.string().trim().min(1).max(80),
  state: z.enum(INDIAN_STATE_CODES),
  reraNumber: optionalText(60).refine((v) => v === null || isPlausibleRera(v), "RERA_FORMAT"),
  gstin: taxId(isValidGstin, "GSTIN_INVALID"),
  pan: taxId(isValidPan, "PAN_INVALID"),
});
export type CompanyProfile = z.infer<typeof companyProfileSchema>;

export const companyLanguagesSchema = z
  .object({ defaultLocale: localeSchema, languages: z.array(localeSchema).min(1).max(11) })
  .refine((v) => v.languages.includes(v.defaultLocale), {
    message: "DEFAULT_NOT_IN_LANGUAGES",
    path: ["languages"],
  });

export const onboardingStepBodySchema = z.object({ step: z.enum(ONBOARDING_STEPS) });

export const CHECKLIST_KEYS = ONBOARDING_CHECKLIST.map((i) => i.key) as [
  (typeof ONBOARDING_CHECKLIST)[number]["key"],
  ...(typeof ONBOARDING_CHECKLIST)[number]["key"][],
];
export const checklistItemSchema = z.object({
  key: z.enum(CHECKLIST_KEYS),
  /** TODO: ready to do now; DONE: already done; COMING_SOON: its module is not built yet. */
  status: z.enum(["TODO", "COMING_SOON", "DONE", "DISMISSED"]),
});
export const checklistUpdateSchema = z.object({
  key: z.enum(CHECKLIST_KEYS),
  dismissed: z.boolean(),
});

export const organizationResponseSchema = companyProfileSchema.extend({
  id: z.uuid(),
  slug: z.string(),
  status: z.enum(ORGANIZATION_STATUSES),
  defaultLocale: localeSchema,
  languages: z.array(localeSchema),
  onboardingStep: z.enum(ONBOARDING_STEPS),
  hasLogo: z.boolean(),
  checklist: z.array(checklistItemSchema),
  createdAt: z.iso.datetime(),
});
export type OrganizationResponse = z.infer<typeof organizationResponseSchema>;

export const securitySettingsSchema = z.object({
  requireTwoStepForAdmins: z.boolean(),
  /** Null = platform default. */
  sessionIdleHours: z.number().int().min(1).nullable(),
  sessionMaxDays: z.number().int().min(1).nullable(),
});
export const securitySettingsResponseSchema = securitySettingsSchema.extend({
  limits: z.object({ maxIdleHours: z.number().int(), maxDays: z.number().int() }),
});

// ---------- team ----------
export const memberSchema = z.object({
  membershipId: z.uuid(),
  userId: z.uuid(),
  name: z.string(),
  email: z.string(),
  role: roleSchema,
  status: z.enum(MEMBERSHIP_STATUSES),
  twoStepEnabled: z.boolean(),
  joinedAt: z.iso.datetime(),
  isYou: z.boolean(),
  /** CRM: a manager's record scope, and a channel partner's firm. */
  managerScope: z.enum(["COMPANY", "TEAMS"]),
  channelPartnerFirmId: z.uuid().nullable(),
});
export const inviteBodySchema = z.object({ email: emailSchema, role: roleSchema });
export const roleBodySchema = z.object({ role: roleSchema });
export const invitationSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  role: roleSchema,
  invitedBy: z.string().nullable(),
  expiresAt: z.iso.datetime(),
  lastSentAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export const ownershipTransferBodySchema = z
  .object({
    toMembershipId: z.uuid(),
    password: passwordSchema.optional(),
    code: twoStepCodeSchema.optional(),
  })
  .refine((v) => v.password || v.code, "Give your password or a two-step code");

export const invitationPreviewSchema = z.object({
  organizationName: z.string(),
  email: z.string(),
  role: roleSchema,
  status: z.enum(["PENDING", "EXPIRED", "ACCEPTED", "REVOKED", "COMPANY_SUSPENDED"]),
  /** True if an account with this email already exists (then log in to accept). */
  accountExists: z.boolean(),
});
export const acceptInviteNewUserSchema = z.object({
  token: linkTokenSchema,
  name: nameSchema,
  password: passwordSchema,
  locale: localeSchema,
  acceptTerms: z.literal(true),
});

// ---------- audit, privacy, support ----------
export const auditQuerySchema = z.object({
  actorUserId: z.uuid().optional(),
  action: z.string().max(80).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export const auditEntrySchema = z.object({
  id: z.uuid(),
  action: z.string(),
  actorType: z.enum(["USER", "PLATFORM_ADMIN", "SYSTEM", "AI_ADVISOR"]),
  actorName: z.string().nullable(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime(),
});
export const auditPageSchema = z.object({
  items: z.array(auditEntrySchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
});

export const privacyRequestBodySchema = z.object({ type: z.enum(PRIVACY_REQUEST_TYPES) });
export const privacyRequestSchema = z.object({
  id: z.uuid(),
  type: z.enum(PRIVACY_REQUEST_TYPES),
  status: z.enum(PRIVACY_REQUEST_STATUSES),
  requestedBy: z.string().nullable(),
  scheduledFor: z.iso.datetime().nullable().optional(),
  cancelledAt: z.iso.datetime().nullable().optional(),
  exportReady: z.boolean().optional(),
  exportExpiresAt: z.iso.datetime().nullable().optional(),
  deletionCertificate: z.unknown().nullable().optional(),
  createdAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
});

export const dataPrincipalRequestSchema = z.object({
  id: z.uuid(),
  contactId: z.uuid().nullable(),
  contactName: z.string(),
  kind: z.enum(["ACCESS_EXPORT", "CORRECTION", "ERASURE"]),
  status: z.enum(["OPEN", "COMPLETED", "PARTIALLY_BLOCKED", "REJECTED"]),
  dueAt: z.iso.datetime(),
  notes: z.string().nullable(),
  resultSummary: z.unknown().nullable(),
  completedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

export const dataPrincipalCorrectBodySchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  notes: z.string().max(4000).optional(),
});

export const dataPrincipalEraseResultSchema = z.object({
  requestId: z.uuid(),
  status: z.enum(["COMPLETED", "PARTIALLY_BLOCKED"]),
  blocks: z.array(z.object({ recordType: z.string(), reason: z.string() })),
});

export const SUPPORT_ACCESS_MAX_HOURS = 72;
export const supportGrantBodySchema = z.object({
  hours: z.number().int().min(1).max(SUPPORT_ACCESS_MAX_HOURS),
  reason: optionalText(500),
});
export const supportGrantSchema = z.object({
  id: z.uuid(),
  grantedBy: z.string().nullable(),
  reason: z.string().nullable(),
  expiresAt: z.iso.datetime(),
  revokedAt: z.iso.datetime().nullable(),
  active: z.boolean(),
  createdAt: z.iso.datetime(),
});

// ---------- platform ----------
export const platformCompanySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  type: z.string(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  status: z.string(),
  createdAt: z.iso.datetime(),
  memberCount: z.number().int(),
});
export const platformCompanyListSchema = z.object({
  items: z.array(platformCompanySchema),
  total: z.number().int(),
});
export const platformCompanyDetailSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  type: z.string(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  status: z.string(),
  defaultLocale: z.string(),
  createdAt: z.iso.datetime(),
  suspendedAt: z.iso.datetime().nullable(),
  suspendedReason: z.string().nullable(),
  memberCount: z.number().int(),
  ownerCount: z.number().int(),
  pendingInvites: z.number().int(),
  supportAccessUntil: z.iso.datetime().nullable(),
});
export const suspendBodySchema = z.object({ reason: z.string().trim().min(3).max(500) });
