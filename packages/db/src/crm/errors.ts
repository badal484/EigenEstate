/** Errors raised by CRM services; the API maps them to stable error codes. */
export class CrmError extends Error {
  constructor(
    readonly code:
      | "NOT_FOUND"
      | "AADHAAR_NOT_ALLOWED"
      | "DUPLICATE_CONTACT"
      | "CONTACT_MERGED"
      | "UNIT_NOT_AVAILABLE"
      | "UNIT_ALREADY_BOOKED"
      | "VERSION_CONFLICT"
      | "VALIDATION_FAILED"
      | "FORBIDDEN",
    readonly details?: unknown,
  ) {
    super(code);
    this.name = "CrmError";
  }
}
