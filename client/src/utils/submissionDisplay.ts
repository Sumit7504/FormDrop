import type { PublicSubmission, SubmissionField } from "../api/forms";

const SIMPLE_EMAIL_REGEX = /^[^\s@<>(),;:"'\\]+@[^\s@<>(),;:"'\\]+\.[^\s@<>(),;:"'\\]+$/;

export function formatFieldValue(value: string | string[]): string {
  return Array.isArray(value) ? value.join(", ") : value;
}

function getFieldText(
  fields: SubmissionField[],
  candidateNames: string[]
): string | null {
  for (const candidate of candidateNames) {
    const found = fields.find(
      (f) => f.name.trim().toLowerCase() === candidate
    );
    if (found) {
      const text = formatFieldValue(found.value).trim();
      if (text.length > 0) {
        return text;
      }
    }
  }
  return null;
}

export function getSubmissionTitle(submission: PublicSubmission): string {
  const byName = getFieldText(submission.data, [
    "name",
    "full_name",
    "fullname",
    "email",
    "subject",
  ]);
  if (byName) {
    return byName;
  }
  const first = submission.data[0];
  if (first) {
    const text = formatFieldValue(first.value).trim();
    if (text.length > 0) {
      return text;
    }
  }
  return "Submission";
}

export function getSubmissionPreview(submission: PublicSubmission): string {
  const message = getFieldText(submission.data, ["message", "body", "note", "comment"]);
  if (message) {
    return message;
  }
  for (const field of submission.data) {
    const text = formatFieldValue(field.value).trim();
    if (text.length > 0) {
      return text;
    }
  }
  return "(No text)";
}

export function getReplyEmail(submission: PublicSubmission): string | null {
  const byEmailField = submission.data.find((f) =>
    f.name.trim().toLowerCase().includes("email")
  );
  if (byEmailField && typeof byEmailField.value === "string") {
    const candidate = byEmailField.value.trim();
    if (
      candidate.length <= 254 &&
      !/[\r\n]/.test(candidate) &&
      SIMPLE_EMAIL_REGEX.test(candidate)
    ) {
      return candidate;
    }
  }

  for (const field of submission.data) {
    if (typeof field.value === "string") {
      const candidate = field.value.trim();
      if (
        candidate.length <= 254 &&
        !/[\r\n]/.test(candidate) &&
        SIMPLE_EMAIL_REGEX.test(candidate)
      ) {
        return candidate;
      }
    }
  }

  return null;
}

export function formatShortDate(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfYesterday = new Date(startOfToday.getTime() - 24 * 60 * 60 * 1000);
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());

  if (startOfDate.getTime() === startOfToday.getTime()) {
    const h = String(date.getHours()).padStart(2, "0");
    const m = String(date.getMinutes()).padStart(2, "0");
    return `${h}:${m}`;
  }
  if (startOfDate.getTime() === startOfYesterday.getTime()) {
    return "Yesterday";
  }
  return `${date.getDate()} ${date.toLocaleString("en-GB", { month: "short" })}`;
}

export function formatFullDateTime(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const day = date.getDate();
  const month = date.toLocaleString("en-GB", { month: "short" });
  const year = date.getFullYear();
  const h = String(date.getHours()).padStart(2, "0");
  const m = String(date.getMinutes()).padStart(2, "0");
  return `${day} ${month} ${year} at ${h}:${m}`;
}

export function formatSpamReason(reason: string | null): string {
  switch (reason) {
    case "honeypot":
      return "Spam trap field (_gotcha) was filled in";
    case "origin_mismatch":
      return "Sent from a different website origin";
    case "turnstile_missing":
      return "Turnstile verification token was missing";
    case "turnstile_failed":
      return "Turnstile verification failed";
    default:
      return "Marked as spam";
  }
}

export function formatNotifyStatus(
  notifyStatus: string,
  notifyEmail: string
): string {
  switch (notifyStatus) {
    case "sent":
      return `Email sent to ${notifyEmail}.`;
    case "pending":
      return "Email alert is being sent.";
    case "failed":
      return "Email alert could not be sent.";
    case "rate_limited":
      return "Email alert skipped (hourly limit of 20 reached).";
    default:
      return "No email alert sent.";
  }
}
