import bcrypt from "bcrypt";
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
  EmailToken,
  RESET_TOKEN_TTL_MS,
  VERIFY_TOKEN_TTL_MS,
  consumeEmailToken,
  issueEmailToken,
} from "../models/EmailToken";
import { Form } from "../models/Form";
import { User, toPublicUser } from "../models/User";
import type { EmailService } from "../services/email";
import { runInBackground } from "../utils/background";
import { AppError } from "../utils/errors";
import {
  SESSION_COOKIE_NAME,
  getClearSessionCookieOptions,
  getSessionCookieOptions,
  signSessionToken,
  verifySessionToken,
} from "../utils/jwt";

const SALT_ROUNDS = 12;
const MAX_PASSWORD_BYTES = 72;
const FORGOT_PASSWORD_MESSAGE =
  "If an account exists for that email, a password reset link has been sent.";

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email("Enter a valid email address"));

const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .refine(
    (value) => Buffer.byteLength(value, "utf8") <= MAX_PASSWORD_BYTES,
    "Password must be at most 72 bytes"
  );

const signupSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
});

const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Password is required"),
});

const tokenSchema = z
  .object({
    token: z.string().trim().min(1, "Token is required"),
  })
  .strict();

const forgotPasswordSchema = z
  .object({
    email: emailSchema,
  })
  .strict();

const resetPasswordSchema = z
  .object({
    token: z.string().trim().min(1, "Token is required"),
    password: passwordSchema,
  })
  .strict();

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === 11000
  );
}

export interface AuthRouterOptions {
  jwtSecret: string;
  isProduction: boolean;
  emailService?: EmailService;
  signupRateLimiter: RequestHandler;
  loginRateLimiter: RequestHandler;
  resendVerificationRateLimiter: RequestHandler;
  forgotPasswordRateLimiter: RequestHandler;
  resetPasswordRateLimiter: RequestHandler;
}

function scheduleEmailVerification(
  emailService: EmailService | undefined,
  userId: Types.ObjectId,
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
      email,
      type: "email_verify",
      ttlMs: VERIFY_TOKEN_TTL_MS,
    });
    await emailService.sendEmailVerification(email, rawToken);
  });
}

export function createAuthRouter(options: AuthRouterOptions): Router {
  const router = Router();
  const requireAuth = createRequireAuth(options.jwtSecret);
  const cookieOptions = getSessionCookieOptions(options.isProduction);
  const clearCookieOptions = getClearSessionCookieOptions(options.isProduction);

  router.post("/signup", options.signupRateLimiter, async (req, res, next) => {
    try {
      const parsed = signupSchema.safeParse(req.body);
      if (!parsed.success) {
        const message = parsed.error.issues[0]?.message ?? "Invalid input";
        next(new AppError(400, "VALIDATION_ERROR", message));
        return;
      }

      const passwordHash = await bcrypt.hash(parsed.data.password, SALT_ROUNDS);
      const user = await User.create({
        email: parsed.data.email,
        passwordHash,
      });

      const token = signSessionToken(
        { sub: user._id.toString(), tokenVersion: user.tokenVersion },
        options.jwtSecret
      );

      res.cookie(SESSION_COOKIE_NAME, token, cookieOptions);
      res.status(201).json({ user: toPublicUser(user) });

      scheduleEmailVerification(options.emailService, user._id, user.email);
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        next(
          new AppError(
            409,
            "EMAIL_EXISTS",
            "An account with this email already exists"
          )
        );
        return;
      }
      next(err);
    }
  });

  router.post("/login", options.loginRateLimiter, async (req, res, next) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        next(
          new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password")
        );
        return;
      }

      const user = await User.findOne({ email: parsed.data.email })
        .select("+passwordHash")
        .exec();

      if (!user) {
        next(
          new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password")
        );
        return;
      }

      const matches = await bcrypt.compare(
        parsed.data.password,
        user.passwordHash
      );
      if (!matches) {
        next(
          new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password")
        );
        return;
      }

      const token = signSessionToken(
        { sub: user._id.toString(), tokenVersion: user.tokenVersion },
        options.jwtSecret
      );

      res.cookie(SESSION_COOKIE_NAME, token, cookieOptions);
      res.status(200).json({ user: toPublicUser(user) });
    } catch (err) {
      next(err);
    }
  });

  router.post("/logout", async (req, res, next) => {
    try {
      const cookies: Record<string, unknown> = req.cookies ?? {};
      const token = cookies[SESSION_COOKIE_NAME];

      if (typeof token === "string" && token.length > 0) {
        const payload = verifySessionToken(token, options.jwtSecret);
        if (payload && Types.ObjectId.isValid(payload.sub)) {
          await User.findOneAndUpdate(
            { _id: payload.sub, tokenVersion: payload.tokenVersion },
            { $inc: { tokenVersion: 1 } }
          ).exec();
        }
      }

      res.clearCookie(SESSION_COOKIE_NAME, clearCookieOptions);
      res.status(200).json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.post("/verify-email", async (req, res, next) => {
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
        "email_verify"
      );
      if (!consumed) {
        next(
          new AppError(
            400,
            "INVALID_TOKEN",
            "Verification link is invalid or has expired"
          )
        );
        return;
      }

      const now = new Date();
      const user = await User.findOneAndUpdate(
        { _id: consumed.userId, email: consumed.email },
        { $set: { emailVerifiedAt: now } },
        { returnDocument: "after" }
      ).exec();

      if (user) {
        await Form.updateMany(
          {
            ownerId: user._id,
            notifyEmail: user.email,
            notifyVerifiedAt: null,
          },
          { $set: { notifyVerifiedAt: now } }
        ).exec();
      }

      res.status(200).json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/resend-verification",
    options.resendVerificationRateLimiter,
    requireAuth,
    (req, res) => {
      const user = req.user!;
      res.status(200).json({ ok: true });

      if (!user.emailVerifiedAt) {
        scheduleEmailVerification(
          options.emailService,
          new Types.ObjectId(user.id),
          user.email
        );
      }
    }
  );

  router.post(
    "/forgot-password",
    options.forgotPasswordRateLimiter,
    async (req, res, next) => {
      try {
        const parsed = forgotPasswordSchema.safeParse(req.body);
        if (!parsed.success) {
          const message = parsed.error.issues[0]?.message ?? "Invalid input";
          next(new AppError(400, "VALIDATION_ERROR", message));
          return;
        }

        const email = parsed.data.email;
        res.status(200).json({ ok: true, message: FORGOT_PASSWORD_MESSAGE });

        if (!options.emailService) {
          return;
        }

        const emailService = options.emailService;
        runInBackground(async () => {
          const user = await User.findOne({ email }).exec();
          if (!user) {
            return;
          }
          const allowed = await consumeEmailQuota(
            `auth-email:${user.email.toLowerCase()}`,
            MAX_AUTH_EMAILS_PER_HOUR_PER_ADDRESS,
            ONE_HOUR_MS
          );
          if (!allowed) {
            return;
          }
          const rawToken = await issueEmailToken({
            userId: user._id,
            email: user.email,
            type: "password_reset",
            ttlMs: RESET_TOKEN_TTL_MS,
          });
          await emailService.sendPasswordReset(user.email, rawToken);
        });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/reset-password",
    options.resetPasswordRateLimiter,
    async (req, res, next) => {
      try {
        const parsed = resetPasswordSchema.safeParse(req.body);
        if (!parsed.success) {
          const message = parsed.error.issues[0]?.message ?? "Invalid input";
          next(new AppError(400, "VALIDATION_ERROR", message));
          return;
        }

        const consumed = await consumeEmailToken(
          parsed.data.token,
          "password_reset"
        );
        if (!consumed) {
          next(
            new AppError(
              400,
              "INVALID_TOKEN",
              "Password reset link is invalid or has expired"
            )
          );
          return;
        }

        const passwordHash = await bcrypt.hash(
          parsed.data.password,
          SALT_ROUNDS
        );
        await User.findByIdAndUpdate(consumed.userId, {
          $set: { passwordHash },
          $inc: { tokenVersion: 1 },
        }).exec();

        await EmailToken.deleteMany({
          userId: consumed.userId,
          type: "password_reset",
          usedAt: null,
        }).exec();

        res.clearCookie(SESSION_COOKIE_NAME, clearCookieOptions);
        res.status(200).json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get("/me", requireAuth, (req, res) => {
    res.status(200).json({ user: req.user });
  });

  return router;
}
