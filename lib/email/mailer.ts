import { isPlaceholderEmail } from "@/lib/auth/identifiers";
import { sendWithSes, sesConfig } from "./ses";

// Outgoing email: teacher and learner verification and password resets only (spec: Email).
// Production sends through AWS SES (EMAIL_TRANSPORT=ses and the SES_* settings); development
// prints to the server console. Without either, sending fails with EmailNotConfiguredError.

export type Email = { to: string; subject: string; text: string };

export class EmailNotConfiguredError extends Error {
  constructor() {
    super("Email sending is not configured on this server yet.");
  }
}

/** Messages sent by the console transport, for tests. */
export const sentInDevelopment: Email[] = [];

export async function sendEmail(email: Email): Promise<void> {
  // Placeholder addresses (class students, username-only learners) can never get mail.
  if (isPlaceholderEmail(email.to)) throw new Error("refusing to email a placeholder address");

  const transport =
    process.env.EMAIL_TRANSPORT ?? (process.env.NODE_ENV === "production" ? "none" : "console");
  if (transport === "console") {
    sentInDevelopment.push(email);
    if (sentInDevelopment.length > 50) sentInDevelopment.shift();
    console.info(`[email] to ${email.to}: ${email.subject}\n${email.text}`);
    return;
  }
  if (transport === "ses") {
    const config = sesConfig(process.env);
    if (!config) throw new EmailNotConfiguredError();
    return sendWithSes(email, config);
  }
  throw new EmailNotConfiguredError();
}
