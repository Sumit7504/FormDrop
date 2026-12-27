import { randomBytes } from "node:crypto";
import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { createRequireAuth } from "../middleware/auth";
import { Form, toPublicForm } from "../models/Form";
import { AppError } from "../utils/errors";

const MAX_NAME_LENGTH = 80;
const MAX_URL_LENGTH = 2048;
const PUBLIC_ID_BYTES = 12;
const MAX_PUBLIC_ID_RETRIES = 3;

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

const updateFormSchema = z
  .object({
    name: formNameSchema.optional(),
    websiteUrl: optionalUrlSchema,
    redirectUrl: optionalUrlSchema,
    active: z.boolean().optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.name !== undefined ||
      data.websiteUrl !== undefined ||
      data.redirectUrl !== undefined ||
      data.active !== undefined,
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

function formNotFound(): AppError {
  return new AppError(404, "FORM_NOT_FOUND", "Form not found");
}

function getParamId(raw: string | string[] | undefined): string | null {
  if (typeof raw !== "string" || !Types.ObjectId.isValid(raw)) {
    return null;
  }
  return raw;
}

export interface FormsRouterOptions {
  jwtSecret: string;
}

export function createFormsRouter(options: FormsRouterOptions): Router {
  const router = Router();
  const requireAuth = createRequireAuth(options.jwtSecret);

  router.use(requireAuth);

  router.get("/", async (req, res, next) => {
    try {
      const ownerId = new Types.ObjectId(req.user!.id);
      const forms = await Form.find({ ownerId })
        .sort({ createdAt: -1, _id: -1 })
        .exec();
      res.status(200).json({ forms: forms.map(toPublicForm) });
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

      for (let attempt = 0; attempt < MAX_PUBLIC_ID_RETRIES; attempt++) {
        try {
          const form = await Form.create({
            ownerId,
            name: parsed.data.name,
            publicId: generatePublicId(),
            websiteUrl: parsed.data.websiteUrl ?? null,
            redirectUrl: parsed.data.redirectUrl ?? null,
            notifyEmail,
            notifyVerifiedAt: null,
            aiEnabled: false,
            active: parsed.data.active,
          });
          res.status(201).json({ form: toPublicForm(form) });
          return;
        } catch (err) {
          if (isDuplicateKeyError(err) && attempt < MAX_PUBLIC_ID_RETRIES - 1) {
            continue;
          }
          throw err;
        }
      }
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
      const form = await Form.findOne({ _id: formId, ownerId }).exec();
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

      const ownerId = new Types.ObjectId(req.user!.id);
      const form = await Form.findOneAndUpdate(
        { _id: formId, ownerId },
        { $set: updates },
        { returnDocument: "after", runValidators: true }
      ).exec();

      if (!form) {
        next(formNotFound());
        return;
      }

      res.status(200).json({ form: toPublicForm(form) });
    } catch (err) {
      next(err);
    }
  });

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

      res.status(200).json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
