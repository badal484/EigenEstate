/**
 * Operational email to our own support address (never a customer or company member): used when
 * one alert kind affects many companies at once. It lives with the hub's delivery code so the
 * platform email sender is called from one place only. It carries counts, never personal data.
 */
import type { EmailSender } from "../email/sender.ts";

export async function sendStaffAlertEmail(
  sender: EmailSender,
  input: { to: string; subject: string; lines: string[]; hint: string },
): Promise<void> {
  await sender.send({
    to: input.to,
    subject: input.subject,
    text: `${input.lines.join("\n")}\n\n${input.hint}`,
    html: `<p>${input.lines.join("<br>")}</p><p>${input.hint}</p>`,
    template: "support_many_companies",
  });
}
