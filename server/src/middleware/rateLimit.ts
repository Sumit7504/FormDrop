import { rateLimit } from "express-rate-limit";

const WINDOW_MS = 15 * 60 * 1000;

export function createSignupRateLimiter() {
  return rateLimit({
    windowMs: WINDOW_MS,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        error: {
          code: "RATE_LIMITED",
          message: "Too many sign-up attempts. Please try again later.",
        },
      });
    },
  });
}

export function createLoginRateLimiter() {
  return rateLimit({
    windowMs: WINDOW_MS,
    limit: 10,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        error: {
          code: "RATE_LIMITED",
          message: "Too many failed login attempts. Please try again later.",
        },
      });
    },
  });
}
