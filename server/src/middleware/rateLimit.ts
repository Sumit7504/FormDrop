import type { Request, Response } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";

const AUTH_WINDOW_MS = 15 * 60 * 1000;
const SUBMIT_WINDOW_MS = 60 * 1000;

function sendRateLimited(_req: Request, res: Response, message: string): void {
  res.status(429).json({
    error: {
      code: "RATE_LIMITED",
      message,
    },
  });
}

export function createSignupRateLimiter() {
  return rateLimit({
    windowMs: AUTH_WINDOW_MS,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      sendRateLimited(
        req,
        res,
        "Too many sign-up attempts. Please try again later."
      );
    },
  });
}

export function createLoginRateLimiter() {
  return rateLimit({
    windowMs: AUTH_WINDOW_MS,
    limit: 10,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      sendRateLimited(
        req,
        res,
        "Too many failed login attempts. Please try again later."
      );
    },
  });
}

export function createResendVerificationRateLimiter() {
  return rateLimit({
    windowMs: AUTH_WINDOW_MS,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      sendRateLimited(
        req,
        res,
        "Too many verification email requests. Please try again later."
      );
    },
  });
}

export function createForgotPasswordRateLimiter() {
  return rateLimit({
    windowMs: AUTH_WINDOW_MS,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      sendRateLimited(
        req,
        res,
        "Too many password reset requests. Please try again later."
      );
    },
  });
}

export function createResetPasswordRateLimiter() {
  return rateLimit({
    windowMs: AUTH_WINDOW_MS,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      sendRateLimited(
        req,
        res,
        "Too many password reset attempts. Please try again later."
      );
    },
  });
}

export function createNotifyEmailIpRateLimiter() {
  return rateLimit({
    windowMs: AUTH_WINDOW_MS,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      sendRateLimited(
        req,
        res,
        "Too many notification email requests. Please try again later."
      );
    },
  });
}

export function createNotifyEmailUserRateLimiter() {
  return rateLimit({
    windowMs: AUTH_WINDOW_MS,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) =>
      req.user?.id ? `user:${req.user.id}` : ipKeyGenerator(req.ip ?? ""),
    handler: (req, res) => {
      sendRateLimited(
        req,
        res,
        "Too many notification email requests for this account. Please try again later."
      );
    },
  });
}

export type RateLimitResponder = (
  req: Request,
  res: Response,
  status: number,
  code: string,
  message: string
) => void;

function getPublicIdParam(req: Request): string {
  const raw = req.params.publicId;
  return typeof raw === "string" ? raw : "unknown";
}

export function createSubmitIpRateLimiter(onLimit: RateLimitResponder) {
  return rateLimit({
    windowMs: SUBMIT_WINDOW_MS,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) =>
      `${ipKeyGenerator(req.ip ?? "")}:${getPublicIdParam(req)}`,
    handler: (req, res) => {
      onLimit(
        req,
        res,
        429,
        "RATE_LIMITED",
        "Too many submissions. Please try again in a minute."
      );
    },
  });
}

export function createSubmitFormRateLimiter(onLimit: RateLimitResponder) {
  return rateLimit({
    windowMs: SUBMIT_WINDOW_MS,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => `form:${getPublicIdParam(req)}`,
    handler: (req, res) => {
      onLimit(
        req,
        res,
        429,
        "RATE_LIMITED",
        "This form is receiving too many submissions. Please try again in a minute."
      );
    },
  });
}
