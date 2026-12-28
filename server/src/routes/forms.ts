import { randomBytes } from "node:crypto";
import { Router, type RequestHandler } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { createRequireAuth } from "../middleware/auth";
import {
  MAX_AUTH_EMAILS_PER_HOUR_PER_ADDRESS,
  ONE_HOUR_MS,
  consumeEmailQuota,
} from "../models/EmailQuota";
import {
  VERIFY_TOKEN_TTL_MS,
  consumeEmailToken,
  issueEmailToken,
} from "../models/EmailToken";
import { Form, toPublicForm, type PublicForm } from "../models/Form";
import {
  Submission,
  toPublicSubmission,
  type SubmissionStatus,
} from "../models/Submission";
import type { EmailService } from "../services/email";
import { runInBackground } from "../utils/background";
import { encryptSecret } from "../utils/crypto";
import {
  MAX_CSV_EXPORT_ROWS,
  buildSubmissionsCsv,
} from "../utils/csv";
import { AppError } from "../utils/errors";

const SUBMISSIONS_PAGE_SIZE = 20;
const MAX_SEARCH_LENGTH = 100;

interface FormSummary extends PublicForm {
  unreadCount: number;
  totalCount: number;
  lastReceivedAt: string | null;
}

interface FormStatsAggregate {
  _id: Types.ObjectId;
  totalCount: number;
  unreadCount: number;
  lastReceivedAt: Date;
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseStatusQuery(raw: unknown): SubmissionStatus {
  return raw === "spam" ? "spam" : "inbox";
}

function parsePageQuery(raw: unknown): number {
  if (typeof raw !== "string" || !/^\d+$/.test(raw.trim())) {
    return 1;
  }
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return 1;
  }
  return parsed;
}

function parseSearchQuery(raw: unknown): string {
  if (typeof raw !== "string") {
    return "";
  }
  return raw.trim().slice(0, MAX_SEARCH_LENGTH);
}

const MAX_NAME_LENGTH = 80;
const MAX_URL_LENGTH = 2048;
const MAX_FORMS_PER_ACCOUNT = 20;
const PUBLIC_ID_BYTES = 12;
const MAX_CREATE_RETRIES = 25;

function parseHttpUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

const httpUrlSchema = z
  .string()
  .trim()
  .max(MAX_URL_LENGTH, `URL must be at most ${MAX_URL_LENGTH} characters`)
  .pipe(z.url("Enter a valid URL"))
  .refine((value) => {
    const parsed = parseHttpUrl(value);
    return (
      parsed !== null &&
      (parsed.protocol === "http:" || parsed.protocol === "https:")
    );
  }, "URL must use http or https")
  .refine((value) => {
    const parsed = parseHttpUrl(value);
    return parsed !== null && parsed.username === "" && parsed.password === "";
  }, "URL must not include a username or password");

const optionalUrlSchema = z.union([httpUrlSchema, z.null()]).optional();

const formNameSchema = z
  .string()
  .trim()
  .min(1, "Form name is required")
  .max(MAX_NAME_LENGTH, `Form name must be at most ${MAX_NAME_LENGTH} characters`);

const createFormSchema = z
  .object({
    name: formNameSchema,
    websiteUrl: optionalUrlSchema,
    redirectUrl: optionalUrlSchema,
    active: z.boolean().default(true),
  })
  .strict();

const turnstileSecretSchema = z.union([
  z
    .string()
    .trim()
    .min(1, "Turnstile secret cannot be empty")
    .max(200, "Turnstile secret is too long"),
  z.null(),
]);

const updateFormSchema = z
  .object({
    name: formNameSchema.optional(),
    websiteUrl: optionalUrlSchema,
    redirectUrl: optionalUrlSchema,
    active: z.boolean().optional(),
    turnstileSecret: turnstileSecretSchema.optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.name !== undefined ||
      data.websiteUrl !== undefined ||
      data.redirectUrl !== undefined ||
      data.active !== undefined ||
      data.turnstileSecret !== undefined,
    "At least one field must be provided"
  );

function generatePublicId(): string {
  return randomBytes(PUBLIC_ID_BYTES).toString("base64url");
}

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === 11000
  );
}

function isFormSlotConflict(err: unknown): boolean {
  if (!isDuplicateKeyError(err)) {
    return false;
  }
  const keyPattern = (err as { keyPattern?: Record<string, unknown> })
    .keyPattern;
  if (keyPattern && "formSlot" in keyPattern) {
    return true;
  }
  return err instanceof Error && err.message.includes("formSlot");
}

function formNotFound(): AppError {
  return new AppError(404, "FORM_NOT_FOUND", "Form not found");
}

function getParamId(raw: string | string[] | undefined): string | null {
  if (typeof raw !== "string" || !Types.ObjectId.isValid(raw)) {
    return null;
  }
  return raw;
}

const notifyEmailSchema = z
  .object({
    notifyEmail: z
      .string()
      .trim()
      .toLowerCase()
      .pipe(z.email("Enter a valid email address")),
  })
  .strict();

const tokenSchema = z
  .object({
    token: z.string().trim().min(1, "Token is required"),
  })
  .strict();

function scheduleNotifyEmailVerification(
  emailService: EmailService | undefined,
  userId: Types.ObjectId,
  formId: Types.ObjectId,
  email: string
): void {
  if (!emailService) {
    return;
  }
  runInBackground(async () => {
    const allowed = await consumeEmailQuota(
      `auth-email:${email.toLowerCase()}`,
      MAX_AUTH_EMAILS_PER_HOUR_PER_ADDRESS,
      ONE_HOUR_MS
    );
    if (!allowed) {
      return;
    }
    const rawToken = await issueEmailToken({
      userId,
      formId,
      email,
      type: "notify_verify",
      ttlMs: VERIFY_TOKEN_TTL_MS,
    });
    await emailService.sendNotifyEmailVerification(email, rawToken);
  });
}

export interface FormsRouterOptions {
  jwtSecret: string;
  encryptionKey?: string;
  emailService?: EmailService;
  notifyEmailIpRateLimiter: RequestHandler;
  notifyEmailUserRateLimiter: RequestHandler;
}

export function createFormsRouter(options: FormsRouterOptions): Router {
  const router = Router();
  const requireAuth = createRequireAuth(options.jwtSecret);

  // Public verification link endpoint (works without login; protected by originCheck).
  router.post("/verify-notify-email", async (req, res, next) => {
    try {
      const parsed = tokenSchema.safeParse(req.body);
      if (!parsed.success) {
        next(
          new AppError(
            400,
            "INVALID_TOKEN",
            "Verification link is invalid or has expired"
          )
        );
        return;
      }

      const consumed = await consumeEmailToken(
        parsed.data.token,
        "notify_verify"
      );
      if (!consumed || !consumed.formId) {
        next(
          new AppError(
            400,
            "INVALID_TOKEN",
            "Verification link is invalid or has expired"
          )
        );
        return;
      }

      await Form.findOneAndUpdate(
        {
          _id: consumed.formId,
          ownerId: consumed.userId,
          notifyEmail: consumed.email,
        },
        { $set: { notifyVerifiedAt: new Date() } },
        { returnDocument: "after" }
      ).exec();

      res.status(200).json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.use(requireAuth);

  router.get("/", async (req, res, next) => {
    try {
      const ownerId = new Types.ObjectId(req.user!.id);
      const forms = await Form.find({ ownerId })
        .select("+turnstileSecret")
        .sort({ createdAt: -1, _id: -1 })
        .exec();

      const stats = await Submission.aggregate<FormStatsAggregate>([
        { $match: { ownerId, status: "inbox" } },
        {
          $group: {
            _id: "$formId",
            totalCount: { $sum: 1 },
            unreadCount: {
              $sum: { $cond: [{ $eq: ["$read", false] }, 1, 0] },
            },
            lastReceivedAt: { $max: "$createdAt" },
          },
        },
      ]).exec();

      const statsByFormId = new Map<string, FormStatsAggregate>();
      for (const entry of stats) {
        statsByFormId.set(entry._id.toString(), entry);
      }

      const result: FormSummary[] = forms.map((form) => {
        const publicForm = toPublicForm(form);
        const formStats = statsByFormId.get(publicForm.id);
        return {
          ...publicForm,
          unreadCount: formStats?.unreadCount ?? 0,
          totalCount: formStats?.totalCount ?? 0,
          lastReceivedAt: formStats?.lastReceivedAt
            ? formStats.lastReceivedAt.toISOString()
            : null,
        };
      });

      res.status(200).json({ forms: result });
    } catch (err) {
      next(err);
    }
  });

  router.post("/", async (req, res, next) => {
    try {
      const parsed = createFormSchema.safeParse(req.body);
      if (!parsed.success) {
        const message = parsed.error.issues[0]?.message ?? "Invalid input";
        next(new AppError(400, "VALIDATION_ERROR", message));
        return;
      }

      const ownerId = new Types.ObjectId(req.user!.id);
      const notifyEmail = req.user!.email;
      const notifyVerifiedAt = req.user!.emailVerifiedAt
        ? new Date(req.user!.emailVerifiedAt)
        : null;

      for (let attempt = 0; attempt < MAX_CREATE_RETRIES; attempt++) {
        const existingForms = await Form.find({ ownerId })
          .select("+formSlot")
          .lean()
          .exec();

        if (existingForms.length >= MAX_FORMS_PER_ACCOUNT) {
          next(
            new AppError(
              403,
              "FORM_LIMIT_REACHED",
              `You can create up to ${MAX_FORMS_PER_ACCOUNT} forms per account.`
            )
          );
          return;
        }

        const usedSlots = new Set<number>();
        for (const doc of existingForms) {
          if (typeof doc.formSlot === "number") {
            usedSlots.add(doc.formSlot);
          }
        }

        let freeSlot: number | null = null;
        for (let slot = 0; slot < MAX_FORMS_PER_ACCOUNT; slot++) {
          if (!usedSlots.has(slot)) {
            freeSlot = slot;
            break;
          }
        }

        if (freeSlot === null) {
          next(
            new AppError(
              403,
              "FORM_LIMIT_REACHED",
              `You can create up to ${MAX_FORMS_PER_ACCOUNT} forms per account.`
            )
          );
          return;
        }

        try {
          const form = await Form.create({
            ownerId,
            formSlot: freeSlot,
            name: parsed.data.name,
            publicId: generatePublicId(),
            websiteUrl: parsed.data.websiteUrl ?? null,
            redirectUrl: parsed.data.redirectUrl ?? null,
            notifyEmail,
            notifyVerifiedAt,
            aiEnabled: false,
            active: parsed.data.active,
          });
          res.status(201).json({ form: toPublicForm(form) });
          return;
        } catch (err) {
          if (
            (isFormSlotConflict(err) || isDuplicateKeyError(err)) &&
            attempt < MAX_CREATE_RETRIES - 1
          ) {
            continue;
          }
          throw err;
        }
      }

      next(
        new AppError(
          403,
          "FORM_LIMIT_REACHED",
          `You can create up to ${MAX_FORMS_PER_ACCOUNT} forms per account.`
        )
      );
    } catch (err) {
      next(err);
    }
  });

  router.get("/:id", async (req, res, next) => {
    try {
      const formId = getParamId(req.params.id);
      if (!formId) {
        next(formNotFound());
        return;
      }

      const ownerId = new Types.ObjectId(req.user!.id);
      const form = await Form.findOne({ _id: formId, ownerId })
        .select("+turnstileSecret")
        .exec();
      if (!form) {
        next(formNotFound());
        return;
      }

      res.status(200).json({ form: toPublicForm(form) });
    } catch (err) {
      next(err);
    }
  });

  router.patch("/:id", async (req, res, next) => {
    try {
      const formId = getParamId(req.params.id);
      if (!formId) {
        next(formNotFound());
        return;
      }

      const parsed = updateFormSchema.safeParse(req.body);
      if (!parsed.success) {
        const message = parsed.error.issues[0]?.message ?? "Invalid input";
        next(new AppError(400, "VALIDATION_ERROR", message));
        return;
      }

      const updates: {
        name?: string;
        websiteUrl?: string | null;
        redirectUrl?: string | null;
        active?: boolean;
        turnstileSecret?: string | null;
      } = {};

      if (parsed.data.name !== undefined) {
        updates.name = parsed.data.name;
      }
      if (parsed.data.websiteUrl !== undefined) {
        updates.websiteUrl = parsed.data.websiteUrl;
      }
      if (parsed.data.redirectUrl !== undefined) {
        updates.redirectUrl = parsed.data.redirectUrl;
      }
      if (parsed.data.active !== undefined) {
        updates.active = parsed.data.active;
      }
      if (parsed.data.turnstileSecret !== undefined) {
        if (parsed.data.turnstileSecret === null) {
          updates.turnstileSecret = null;
        } else {
          if (!options.encryptionKey) {
            next(
              new AppError(
                500,
                "ENCRYPTION_NOT_CONFIGURED",
                "Encryption key is not configured"
              )
            );
            return;
          }
          updates.turnstileSecret = encryptSecret(
            parsed.data.turnstileSecret,
            options.encryptionKey
          );
        }
      }

      const ownerId = new Types.ObjectId(req.user!.id);
      const form = await Form.findOneAndUpdate(
        { _id: formId, ownerId },
        { $set: updates },
        { returnDocument: "after", runValidators: true }
      )
        .select("+turnstileSecret")
        .exec();

      if (!form) {
        next(formNotFound());
        return;
      }

      res.status(200).json({ form: toPublicForm(form) });
    } catch (err) {
      next(err);
    }
  });

  router.get("/:id/submissions/export", async (req, res, next) => {
    try {
      const formId = getParamId(req.params.id);
      if (!formId) {
        next(formNotFound());
        return;
      }

      const ownerId = new Types.ObjectId(req.user!.id);
      const formObjectId = new Types.ObjectId(formId);
      const form = await Form.findOne({ _id: formObjectId, ownerId })
        .select("_id publicId")
        .exec();
      if (!form) {
        next(formNotFound());
        return;
      }

      const status = parseStatusQuery(req.query.status);
      const rows = await Submission.find({
        ownerId,
        formId: formObjectId,
        status,
      })
        .select("createdAt status spamReason read data")
        .sort({ createdAt: -1, _id: -1 })
        .limit(MAX_CSV_EXPORT_ROWS)
        .lean()
        .exec();

      const csv = buildSubmissionsCsv(rows);
      const safeId = form.publicId.replace(/[^a-zA-Z0-9_-]/g, "");

      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="submissions-${safeId}-${status}.csv"`
      );
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.status(200).send(csv);
    } catch (err) {
      next(err);
    }
  });

  router.get("/:id/submissions", async (req, res, next) => {
    try {
      const formId = getParamId(req.params.id);
      if (!formId) {
        next(formNotFound());
        return;
      }

      const ownerId = new Types.ObjectId(req.user!.id);
      const formObjectId = new Types.ObjectId(formId);
      const form = await Form.findOne({ _id: formObjectId, ownerId })
        .select("_id")
        .exec();
      if (!form) {
        next(formNotFound());
        return;
      }

      const status = parseStatusQuery(req.query.status);
      const page = parsePageQuery(req.query.page);
      const search = parseSearchQuery(req.query.search);

      const filter: Record<string, unknown> = {
        ownerId,
        formId: formObjectId,
        status,
      };
      if (search.length > 0) {
        filter["data.value"] = {
          $regex: escapeRegex(search),
          $options: "i",
        };
      }

      const skip = (page - 1) * SUBMISSIONS_PAGE_SIZE;
      const [submissions, total, inboxCount, spamCount] = await Promise.all([
        Submission.find(filter)
          .sort({ createdAt: -1, _id: -1 })
          .skip(skip)
          .limit(SUBMISSIONS_PAGE_SIZE)
          .exec(),
        Submission.countDocuments(filter).exec(),
        Submission.countDocuments({
          ownerId,
          formId: formObjectId,
          status: "inbox",
        }).exec(),
        Submission.countDocuments({
          ownerId,
          formId: formObjectId,
          status: "spam",
        }).exec(),
      ]);

      const totalPages = Math.ceil(total / SUBMISSIONS_PAGE_SIZE);

      res.status(200).json({
        submissions: submissions.map(toPublicSubmission),
        page,
        totalPages,
        pageSize: SUBMISSIONS_PAGE_SIZE,
        total,
        counts: {
          inbox: inboxCount,
          spam: spamCount,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/:id/notify-email",
    options.notifyEmailIpRateLimiter,
    options.notifyEmailUserRateLimiter,
    async (req, res, next) => {
      try {
        const user = req.user!;
        if (!user.emailVerifiedAt) {
          next(
            new AppError(
              403,
              "EMAIL_NOT_VERIFIED",
              "Verify your account email before changing notification email"
            )
          );
          return;
        }

        const formId = getParamId(req.params.id);
        if (!formId) {
          next(formNotFound());
          return;
        }

        const parsed = notifyEmailSchema.safeParse(req.body);
        if (!parsed.success) {
          const message = parsed.error.issues[0]?.message ?? "Invalid input";
          next(new AppError(400, "VALIDATION_ERROR", message));
          return;
        }

        const ownerId = new Types.ObjectId(user.id);
        const existing = await Form.findOne({ _id: formId, ownerId })
          .select("+turnstileSecret")
          .exec();
        if (!existing) {
          next(formNotFound());
          return;
        }

        const nextEmail = parsed.data.notifyEmail;

        if (nextEmail === user.email) {
          const updated = await Form.findOneAndUpdate(
            { _id: formId, ownerId },
            {
              $set: {
                notifyEmail: user.email,
                notifyVerifiedAt: new Date(user.emailVerifiedAt),
              },
            },
            { returnDocument: "after", runValidators: true }
          )
            .select("+turnstileSecret")
            .exec();
          if (!updated) {
            next(formNotFound());
            return;
          }
          res.status(200).json({ form: toPublicForm(updated) });
          return;
        }

        if (nextEmail === existing.notifyEmail && existing.notifyVerifiedAt) {
          res.status(200).json({ form: toPublicForm(existing) });
          return;
        }

        const updated = await Form.findOneAndUpdate(
          { _id: formId, ownerId },
          {
            $set: {
              notifyEmail: nextEmail,
              notifyVerifiedAt: null,
            },
          },
          { returnDocument: "after", runValidators: true }
        )
          .select("+turnstileSecret")
          .exec();
        if (!updated) {
          next(formNotFound());
          return;
        }

        res.status(200).json({ form: toPublicForm(updated) });

        scheduleNotifyEmailVerification(
          options.emailService,
          ownerId,
          updated._id,
          nextEmail
        );
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/:id/notify-email/resend",
    options.notifyEmailIpRateLimiter,
    options.notifyEmailUserRateLimiter,
    async (req, res, next) => {
      try {
        const user = req.user!;
        if (!user.emailVerifiedAt) {
          next(
            new AppError(
              403,
              "EMAIL_NOT_VERIFIED",
              "Verify your account email before changing notification email"
            )
          );
          return;
        }

        const formId = getParamId(req.params.id);
        if (!formId) {
          next(formNotFound());
          return;
        }

        const ownerId = new Types.ObjectId(user.id);
        const form = await Form.findOne({ _id: formId, ownerId })
        .select("+turnstileSecret")
        .exec();
        if (!form) {
          next(formNotFound());
          return;
        }

        res.status(200).json({ ok: true });

        if (!form.notifyVerifiedAt) {
          scheduleNotifyEmailVerification(
            options.emailService,
            ownerId,
            form._id,
            form.notifyEmail
          );
        }
      } catch (err) {
        next(err);
      }
    }
  );

  router.delete("/:id", async (req, res, next) => {
    try {
      const formId = getParamId(req.params.id);
      if (!formId) {
        next(formNotFound());
        return;
      }

      const ownerId = new Types.ObjectId(req.user!.id);
      const deleted = await Form.findOneAndDelete({ _id: formId, ownerId }).exec();
      if (!deleted) {
        next(formNotFound());
        return;
      }

      await Submission.deleteMany({ formId: deleted._id, ownerId }).exec();

      res.status(200).json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
