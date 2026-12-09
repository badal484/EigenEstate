/**
 * The platform email sender (account and team emails from Eigen Estate itself). It lives with
 * the other provider adapters in notify/adapters: only that folder talks to providers.
 */
export {
  createEmailSender,
  createFileSender,
  createSmtpSender,
  sharedEmailAddress,
  type EmailMessage,
  type EmailSender,
} from "../notify/adapters/platform-email.ts";
