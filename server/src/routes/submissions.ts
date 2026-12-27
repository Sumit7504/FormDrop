import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { createRequireAuth } from "../middleware/auth";
import { Submission, toPublicSubmission } from "../models/Submission";
import { AppError } from "../utils/errors";

const updateSubmissionSchema = z
  .object({
    read: z.boolean().optional(),
    status: z.enum(["inbox", "spam"]).optional(),
  })
  .strict()
  .refine(
    (data) => data.read !== undefined || data.status !== undefined,
    "At least one field must be provided"
  );

function submissionNotFound(): AppError {
  return new AppError(404, "SUBMISSION_NOT_FOUND", "Submission not found");
}

function getParamId(raw: string | string[] | undefined): string | null {
  if (typeof raw !== "string" || !Types.ObjectId.isValid(raw)) {
    return null;
  }
  return raw;
}

export interface SubmissionsRouterOptions {
  jwtSecret: string;
}

export function createSubmissionsRouter(
  options: SubmissionsRouterOptions
): Router {
  const router = Router();
  const requireAuth = createRequireAuth(options.jwtSecret);

  router.use(requireAuth);

  router.get("/:id", async (req, res, next) => {
    try {
      const submissionId = getParamId(req.params.id);
      if (!submissionId) {
        next(submissionNotFound());
        return;
      }

      const ownerId = new Types.ObjectId(req.user!.id);
      const submission = await Submission.findOne({
        _id: submissionId,
        ownerId,
      }).exec();
      if (!submission) {
        next(submissionNotFound());
        return;
      }

      res.status(200).json({ submission: toPublicSubmission(submission) });
    } catch (err) {
      next(err);
    }
  });

  router.patch("/:id", async (req, res, next) => {
    try {
      const submissionId = getParamId(req.params.id);
      if (!submissionId) {
        next(submissionNotFound());
        return;
      }

      const parsed = updateSubmissionSchema.safeParse(req.body);
      if (!parsed.success) {
        const message = parsed.error.issues[0]?.message ?? "Invalid input";
        next(new AppError(400, "VALIDATION_ERROR", message));
        return;
      }

      const updates: {
        read?: boolean;
        status?: "inbox" | "spam";
        spamReason?: string | null;
      } = {};

      if (parsed.data.read !== undefined) {
        updates.read = parsed.data.read;
      }
      if (parsed.data.status !== undefined) {
        updates.status = parsed.data.status;
        if (parsed.data.status === "inbox") {
          updates.spamReason = null;
        }
      }

      const ownerId = new Types.ObjectId(req.user!.id);
      const submission = await Submission.findOneAndUpdate(
        { _id: submissionId, ownerId },
        { $set: updates },
        { returnDocument: "after", runValidators: true }
      ).exec();

      if (!submission) {
        next(submissionNotFound());
        return;
      }

      res.status(200).json({ submission: toPublicSubmission(submission) });
    } catch (err) {
      next(err);
    }
  });

  router.delete("/:id", async (req, res, next) => {
    try {
      const submissionId = getParamId(req.params.id);
      if (!submissionId) {
        next(submissionNotFound());
        return;
      }

      const ownerId = new Types.ObjectId(req.user!.id);
      const deleted = await Submission.findOneAndDelete({
        _id: submissionId,
        ownerId,
      }).exec();
      if (!deleted) {
        next(submissionNotFound());
        return;
      }

      res.status(200).json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
