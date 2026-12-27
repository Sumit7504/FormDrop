import bcrypt from "bcrypt";
import { Router, type RequestHandler } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { User, toPublicUser } from "../models/User";
import { createRequireAuth } from "../middleware/auth";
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

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email("Enter a valid email address"));

const signupSchema = z.object({
  email: emailSchema,
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .refine(
      (value) => Buffer.byteLength(value, "utf8") <= MAX_PASSWORD_BYTES,
      "Password must be at most 72 bytes"
    ),
});

const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Password is required"),
});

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
  signupRateLimiter: RequestHandler;
  loginRateLimiter: RequestHandler;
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

  router.get("/me", requireAuth, (req, res) => {
    res.status(200).json({ user: req.user });
  });

  return router;
}
