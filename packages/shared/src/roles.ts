/** Roles a person can have inside one organization (company). */
export const MEMBERSHIP_ROLES = [
  "OWNER",
  "ADMIN",
  "MANAGER",
  "AGENT",
  "CHANNEL_PARTNER",
  "VIEWER",
] as const;
export type MembershipRole = (typeof MEMBERSHIP_ROLES)[number];

export const ORGANIZATION_STATUSES = ["ACTIVE", "SUSPENDED", "ARCHIVED"] as const;
export type OrganizationStatus = (typeof ORGANIZATION_STATUSES)[number];

export const USER_STATUSES = ["INVITED", "ACTIVE", "DISABLED"] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const ORGANIZATION_TYPES = ["BROKERAGE", "CHANNEL_PARTNER", "DEVELOPER", "OTHER"] as const;
export type OrganizationType = (typeof ORGANIZATION_TYPES)[number];

export const MEMBERSHIP_STATUSES = ["ACTIVE", "DEACTIVATED"] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];

export const PRIVACY_REQUEST_TYPES = ["EXPORT", "DELETION"] as const;
export type PrivacyRequestType = (typeof PRIVACY_REQUEST_TYPES)[number];
export const PRIVACY_REQUEST_STATUSES = [
  "REQUESTED",
  "IN_PROGRESS",
  "COMPLETED",
  "CANCELLED",
] as const;

/** The last build step that is finished; checklist items from later steps show "coming soon". */
export const BUILT_UP_TO_PROMPT = 9;

/** Items on the home-page checklist. Each becomes available when its module is built. */
export const ONBOARDING_CHECKLIST = [
  { key: "add_project", availableFromPrompt: 3 },
  { key: "connect_whatsapp", availableFromPrompt: 4 },
  { key: "setup_ai_advisor", availableFromPrompt: 5 },
  { key: "setup_voice_advisor", availableFromPrompt: 6 },
  { key: "upload_documents", availableFromPrompt: 8 },
  { key: "choose_plan", availableFromPrompt: 9 },
] as const;
export type ChecklistKey = (typeof ONBOARDING_CHECKLIST)[number]["key"];

/** Company wizard steps, saved as the company's onboarding step. */
export const ONBOARDING_STEPS = ["COMPANY", "LANGUAGES", "TEAM", "DONE"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];
