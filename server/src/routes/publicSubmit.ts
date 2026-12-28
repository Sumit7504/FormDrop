import cors from "cors";
import express, {
  Router,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import {
  MAX_ALERTS_PER_HOUR_PER_FORM,
  MAX_INBOX_PER_DAY_PER_FORM,
  MAX_SPAM_PER_DAY_PER_FORM,
  ONE_DAY_MS,
  ONE_HOUR_MS,
  consumeEmailQuota,
} from "../models/EmailQuota";
import { Form } from "../models/Form";
import { Submission, type SubmissionField } from "../models/Submission";
import type { EmailService } from "../services/email";
import type { TurnstileVerifier } from "../services/turnstile";
import { runInBackground } from "../utils/background";
import { decryptSecret } from "../utils/crypto";

const MAX_FIELDS = 50;
const MAX_BODY_LIMIT = "100kb";

interface BodyParserError extends Error {
  status?: number;
  statusCode?: number;
  type?: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderHtmlPage(title: string, message: string): string {
  const safeTitle = escapeHtml(title);
  const safeMessage = escapeHtml(message);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle}</title>
  <style>
    body { margin: 0; font-family: "Public Sans", system-ui, -apple-system, sans-serif; background: #F6F7F9; color: #18212F; display: flex; min-height: 100vh; align-items: center; justify-content: center; padding: 24px; box-sizing: border-box; }
    main { background: #FFFFFF; border: 1px solid #E1E5EC; border-radius: 10px; max-width: 480px; width: 100%; padding: 32px; box-sizing: border-box; }
    h1 { margin: 0 0 12px; font-size: 22px; font-weight: 600; }
    p { margin: 0; color: #556070; line-height: 1.5; font-size: 15px; }
  </style>
</head>
<body>
  <main>
    <h1>${safeTitle}</h1>
    <p>${safeMessage}</p>
  </main>
</body>
</html>`;
}

export function wantsHtmlResponse(req: Request): boolean {
  const contentType = req.get("Content-Type") ?? "";
  const isJsonContent = contentType.toLowerCase().includes("application/json");
  if (isJsonContent) {
    return false;
  }
  const accept = req.get("Accept") ?? "";
  if (
    accept.toLowerCase().includes("application/json") &&
    !accept.toLowerCase().includes("text/html")
  ) {
    return false;
  }
  return true;
}

export function sendSubmitError(
  req: Request,
  res: Response,
  status: number,
  code: string,
  message: string
): void {
  if (wantsHtmlResponse(req)) {
    const title = status === 404 ? "Form not found" : "Submission failed";
    res.status(status).type("html").send(renderHtmlPage(title, message));
    return;
  }

  res.status(status).json({
    error: { code, message },
  });
}

function isSafeRedirectUrl(raw: string | null): raw is string {
  if (!raw) {
    return false;
  }
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function sendSubmitSuccess(
  req: Request,
  res: Response,
  redirectUrl: string | null
): void {
  if (wantsHtmlResponse(req)) {
    if (isSafeRedirectUrl(redirectUrl)) {
      res.redirect(303, redirectUrl);
      return;
    }
    res
      .status(200)
      .type("html")
      .send(
        renderHtmlPage(
          "Thank you",
          "Your message has been received. You can close this tab."
        )
      );
    return;
  }

  res.status(200).json({ ok: true });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function isTextOrTextList(value: unknown): value is string | string[] {
  if (typeof value === "string") {
    return true;
  }
  if (Array.isArray(value)) {
    return value.every((item) => typeof item === "string");
  }
  return false;
}

function isNonEmptyValue(value: string | string[]): boolean {
  if (typeof value === "string") {
    return value.trim().length > 0;
  }
  return value.some((item) => item.trim().length > 0);
}

function normalizeHostname(raw: string | undefined | null): string | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.toLowerCase() === "null") {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

export interface PublicSubmitRouterOptions {
  submitIpRateLimiter: RequestHandler;
  submitFormRateLimiter: RequestHandler;
  emailService?: EmailService;
  encryptionKey?: string;
  turnstileVerifier?: TurnstileVerifier;
}

export function createPublicSubmitRouter(
  options: PublicSubmitRouterOptions
): Router {
  const router = Router();

  // Public CORS for any origin without credentials; preflight runs before rate limits.
  router.use(
    cors({
      origin: "*",
      credentials: false,
      methods: ["POST", "OPTIONS"],
      allowedHeaders: ["Content-Type"],
    })
  );

  router.post(
    "/:publicId",
    options.submitIpRateLimiter,
    options.submitFormRateLimiter,
    (req, res, next) => {
      const supported = req.is([
        "application/json",
        "application/x-www-form-urlencoded",
      ]);
      if (!supported) {
        sendSubmitError(
          req,
          res,
          415,
          "UNSUPPORTED_MEDIA_TYPE",
          "Content-Type must be application/json or application/x-www-form-urlencoded."
        );
        return;
      }
      next();
    },
    express.json({ limit: MAX_BODY_LIMIT }),
    express.urlencoded({ extended: false, limit: MAX_BODY_LIMIT }),
    async (req, res, next) => {
      try {
        const publicId =
          typeof req.params.publicId === "string" ? req.params.publicId : "";
        const form = await Form.findOne({ publicId, active: true })
          .select("+turnstileSecret")
          .exec();
        if (!form) {
          sendSubmitError(req, res, 404, "FORM_NOT_FOUND", "Form not found.");
          return;
        }

        if (!isPlainObject(req.body)) {
          sendSubmitError(
            req,
            res,
            400,
            "VALIDATION_ERROR",
            "Submission body must be an object of fields."
          );
          return;
        }

        const fields: SubmissionField[] = [];
        let gotchaTriggered = false;
        let hasAnyNonEmptyValue = false;
        let turnstileToken = "";

        for (const [key, rawValue] of Object.entries(req.body)) {
          if (key === "_gotcha") {
            if (isTextOrTextList(rawValue) && isNonEmptyValue(rawValue)) {
              gotchaTriggered = true;
            }
            continue;
          }

          if (key === "cf-turnstile-response") {
            if (typeof rawValue === "string") {
              turnstileToken = rawValue.trim();
            }
            continue;
          }

          if (key.startsWith("_")) {
            continue;
          }

          if (fields.length >= MAX_FIELDS) {
            sendSubmitError(
              req,
              res,
              400,
              "TOO_MANY_FIELDS",
              `A submission can have at most ${MAX_FIELDS} fields.`
            );
            return;
          }

          if (!isTextOrTextList(rawValue)) {
            sendSubmitError(
              req,
              res,
              400,
              "VALIDATION_ERROR",
              "Field values must be text or lists of text."
            );
            return;
          }

          if (isNonEmptyValue(rawValue)) {
            hasAnyNonEmptyValue = true;
          }

          fields.push({ name: key, value: rawValue });
        }

        if (!gotchaTriggered && (fields.length === 0 || !hasAnyNonEmptyValue)) {
          sendSubmitError(
            req,
            res,
            400,
            "VALIDATION_ERROR",
            "Submission cannot be empty."
          );
          return;
        }

        let status: "inbox" | "spam" = "inbox";
        let spamReason: string | null = null;

        if (gotchaTriggered) {
          status = "spam";
          spamReason = "honeypot";
        } else if (form.turnstileSecret) {
          if (!turnstileToken) {
            status = "spam";
            spamReason = "turnstile_missing";
          } else if (options.turnstileVerifier && options.encryptionKey) {
            let decryptedSecret: string | null = null;
            try {
              decryptedSecret = decryptSecret(
                form.turnstileSecret,
                options.encryptionKey
              );
            } catch {
              decryptedSecret = null;
            }

            if (decryptedSecret !== null) {
              const result = await options.turnstileVerifier.verify({
                secret: decryptedSecret,
                token: turnstileToken,
                remoteIp: req.ip,
              });
              if (result === "failed") {
                status = "spam";
                spamReason = "turnstile_failed";
              }
            }
          }
        }

        if (status === "inbox") {
          const websiteHost = normalizeHostname(form.websiteUrl);
          const originHost = normalizeHostname(req.get("Origin"));
          if (websiteHost && originHost && websiteHost !== originHost) {
            status = "spam";
            spamReason = "origin_mismatch";
          }
        }

        // Separate daily caps so spam floods never consume real message quota.
        if (status === "spam") {
          const spamAllowed = await consumeEmailQuota(
            `submit-spam-day:${form._id.toString()}`,
            MAX_SPAM_PER_DAY_PER_FORM,
            ONE_DAY_MS
          );
          if (!spamAllowed) {
            sendSubmitSuccess(req, res, form.redirectUrl);
            return;
          }
        } else {
          const inboxAllowed = await consumeEmailQuota(
            `submit-inbox-day:${form._id.toString()}`,
            MAX_INBOX_PER_DAY_PER_FORM,
            ONE_DAY_MS
          );
          if (!inboxAllowed) {
            sendSubmitError(
              req,
              res,
              429,
              "DAILY_LIMIT_REACHED",
              "This form has reached its daily message limit. Please try again tomorrow."
            );
            return;
          }
        }

        const submission = await Submission.create({
          ownerId: form.ownerId,
          formId: form._id,
          data: fields,
          status,
          spamReason,
          read: false,
          notifyStatus: "none",
          ai: null,
        });

        sendSubmitSuccess(req, res, form.redirectUrl);

        if (
          options.emailService &&
          status === "inbox" &&
          form.notifyVerifiedAt !== null
        ) {
          const emailService = options.emailService;
          const submissionDocId = submission._id;
          const submissionId = submission._id.toString();
          const formId = form._id.toString();
          const formName = form.name;
          const to = form.notifyEmail;

          runInBackground(async () => {
            const allowed = await consumeEmailQuota(
              `alert:${formId}`,
              MAX_ALERTS_PER_HOUR_PER_FORM,
              ONE_HOUR_MS
            );
            if (!allowed) {
              await Submission.findByIdAndUpdate(submissionDocId, {
                $set: { notifyStatus: "rate_limited" },
              }).exec();
              return;
            }

            await Submission.findByIdAndUpdate(submissionDocId, {
              $set: { notifyStatus: "pending" },
            }).exec();

            try {
              await emailService.sendSubmissionAlert({
                to,
                formName,
                formId,
                submissionId,
                data: fields,
              });
              await Submission.findByIdAndUpdate(submissionDocId, {
                $set: { notifyStatus: "sent" },
              }).exec();
            } catch {
              await Submission.findByIdAndUpdate(submissionDocId, {
                $set: { notifyStatus: "failed" },
              }).exec();
            }
          });
        }
      } catch (err) {
        next(err);
      }
    }
  );

  // Parser error handler scoped to /f so browser form posts get HTML on 400/413.
  router.use(
    (err: unknown, req: Request, res: Response, next: NextFunction): void => {
      if (typeof err === "object" && err !== null) {
        const bodyErr = err as BodyParserError;
        const status = bodyErr.status ?? bodyErr.statusCode;

        if (
          bodyErr.type === "entity.too.large" ||
          status === 413
        ) {
          sendSubmitError(
            req,
            res,
            413,
            "PAYLOAD_TOO_LARGE",
            "Submission body is too large (maximum 100 KB)."
          );
          return;
        }

        if (
          bodyErr.type === "entity.parse.failed" ||
          (err instanceof SyntaxError && status === 400)
        ) {
          sendSubmitError(
            req,
            res,
            400,
            "INVALID_JSON",
            "Request body contains invalid JSON."
          );
          return;
        }
      }

      next(err);
    }
  );

  return router;
}
