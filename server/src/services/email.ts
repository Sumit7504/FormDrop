import { Resend } from "resend";
import type { SubmissionField } from "../models/Submission";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}

export function createNoopEmailSender(): EmailSender {
  return {
    async send(): Promise<void> {
      // No-op sender used when tests do not inspect outgoing emails.
    },
  };
}

export function createResendEmailSender(
  apiKey: string,
  from: string
): EmailSender {
  const resend = new Resend(apiKey);

  return {
    async send(message: EmailMessage): Promise<void> {
      const result = await resend.emails.send({
        from,
        to: message.to,
        subject: message.subject,
        text: message.text,
      });

      if (result.error) {
        throw new Error("Email delivery failed");
      }
    },
  };
}

function sanitizeSubjectPart(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function formatSubmissionFields(fields: SubmissionField[]): string {
  return fields
    .map((field) => {
      const val = Array.isArray(field.value)
        ? field.value.join(", ")
        : field.value;
      return `${field.name}: ${val}`;
    })
    .join("\n");
}

export interface EmailService {
  sendEmailVerification(to: string, rawToken: string): Promise<void>;
  sendNotifyEmailVerification(to: string, rawToken: string): Promise<void>;
  sendPasswordReset(to: string, rawToken: string): Promise<void>;
  sendSubmissionAlert(input: {
    to: string;
    formName: string;
    formId: string;
    submissionId: string;
    data: SubmissionField[];
  }): Promise<void>;
}

export function createEmailService(
  sender: EmailSender,
  appUrl: string
): EmailService {
  const appOrigin = new URL(appUrl).origin;

  return {
    async sendEmailVerification(to: string, rawToken: string): Promise<void> {
      const link = `${appOrigin}/verify-email?token=${encodeURIComponent(rawToken)}`;
      await sender.send({
        to,
        subject: "Verify your Formdrop email address",
        text: [
          "Please verify your email address by opening the link below:",
          "",
          link,
          "",
          "This link expires in 24 hours and can only be used once.",
          "If you did not create a Formdrop account, you can ignore this email.",
        ].join("\n"),
      });
    },

    async sendNotifyEmailVerification(
      to: string,
      rawToken: string
    ): Promise<void> {
      const link = `${appOrigin}/verify-notify-email?token=${encodeURIComponent(rawToken)}`;
      await sender.send({
        to,
        subject: "Confirm notification email for Formdrop",
        text: [
          "A Formdrop account requested to send form alerts to this email address.",
          "Confirm this address by opening the link below:",
          "",
          link,
          "",
          "This link expires in 24 hours and can only be used once.",
          "If you did not expect this email, you can ignore it.",
        ].join("\n"),
      });
    },

    async sendPasswordReset(to: string, rawToken: string): Promise<void> {
      const link = `${appOrigin}/reset-password?token=${encodeURIComponent(rawToken)}`;
      await sender.send({
        to,
        subject: "Reset your Formdrop password",
        text: [
          "You requested a password reset for your Formdrop account.",
          "Open the link below to choose a new password:",
          "",
          link,
          "",
          "This link expires in 1 hour and can only be used once.",
          "If you did not request a password reset, you can ignore this email.",
        ].join("\n"),
      });
    },

    async sendSubmissionAlert(input): Promise<void> {
      const safeName = sanitizeSubjectPart(input.formName) || "Form";
      const link = `${appOrigin}/forms/${encodeURIComponent(input.formId)}?submission=${encodeURIComponent(input.submissionId)}`;
      const body = formatSubmissionFields(input.data);

      await sender.send({
        to: input.to,
        subject: `New submission: ${safeName}`,
        text: [
          `New message received for ${safeName}.`,
          "",
          body,
          "",
          `View in dashboard: ${link}`,
        ].join("\n"),
      });
    },
  };
}
