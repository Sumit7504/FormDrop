import path from "node:path";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { createAuthRouter } from "./routes/auth";
import { createFormsRouter } from "./routes/forms";
import { healthRouter } from "./routes/health";
import {
  createPublicSubmitRouter,
  sendSubmitError,
} from "./routes/publicSubmit";
import { createSubmissionsRouter } from "./routes/submissions";
import { errorHandler } from "./middleware/errorHandler";
import { notFoundHandler } from "./middleware/notFound";
import { createOriginCheck } from "./middleware/originCheck";
import {
  createForgotPasswordRateLimiter,
  createLoginRateLimiter,
  createNotifyEmailIpRateLimiter,
  createNotifyEmailUserRateLimiter,
  createResendVerificationRateLimiter,
  createResetPasswordRateLimiter,
  createSignupRateLimiter,
  createSubmitFormRateLimiter,
  createSubmitIpRateLimiter,
} from "./middleware/rateLimit";
import { createEmailService, type EmailSender } from "./services/email";
import type { TurnstileVerifier } from "./services/turnstile";

export interface AppConfig {
  NODE_ENV: "development" | "test" | "production";
  APP_URL: string;
  JWT_SECRET: string;
  encryptionKey?: string;
  emailSender?: EmailSender;
  turnstileVerifier?: TurnstileVerifier;
  trustProxy?: number;
  debugIp?: boolean;
  clientDistDir?: string;
}

function isApiOrSubmitPath(reqPath: string): boolean {
  return (
    reqPath === "/api" ||
    reqPath.startsWith("/api/") ||
    reqPath === "/f" ||
    reqPath.startsWith("/f/")
  );
}

export function createApp(config: AppConfig): express.Express {
  const app = express();
  const allowedOrigin = new URL(config.APP_URL).origin;
  const isProduction = config.NODE_ENV === "production";
  const emailService = config.emailSender
    ? createEmailService(config.emailSender, config.APP_URL)
    : undefined;

  app.set("trust proxy", config.trustProxy && config.trustProxy > 0 ? config.trustProxy : false);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "https://fonts.googleapis.com", "'unsafe-inline'"],
          fontSrc: ["'self'", "https://fonts.gstatic.com"],
          imgSrc: ["'self'", "data:"],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    })
  );
  app.use(cookieParser());

  // Public submission route runs BEFORE dashboard body parsers and /api CORS.
  const submitIpRateLimiter = createSubmitIpRateLimiter(sendSubmitError);
  const submitFormRateLimiter = createSubmitFormRateLimiter(sendSubmitError);
  app.use(
    "/f",
    createPublicSubmitRouter({
      submitIpRateLimiter,
      submitFormRateLimiter,
      emailService,
      encryptionKey: config.encryptionKey,
      turnstileVerifier: config.turnstileVerifier,
    })
  );

  app.use(express.json({ limit: "100kb" }));

  const apiCors = cors({
    origin: allowedOrigin,
    credentials: true,
  });
  const originCheck = createOriginCheck(allowedOrigin);
  const signupRateLimiter = createSignupRateLimiter();
  const loginRateLimiter = createLoginRateLimiter();
  const resendVerificationRateLimiter = createResendVerificationRateLimiter();
  const forgotPasswordRateLimiter = createForgotPasswordRateLimiter();
  const resetPasswordRateLimiter = createResetPasswordRateLimiter();
  const notifyEmailIpRateLimiter = createNotifyEmailIpRateLimiter();
  const notifyEmailUserRateLimiter = createNotifyEmailUserRateLimiter();

  app.use("/api", apiCors);
  app.use("/api/health", healthRouter);

  if (config.debugIp) {
    app.get("/api/debug-ip", (req, res) => {
      const forwarded = req.get("X-Forwarded-For") ?? "";
      const xForwardedForCount = forwarded
        .split(",")
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0).length;

      res.status(200).json({
        ip: req.ip ?? "",
        xForwardedForCount,
      });
    });
  }

  app.use(
    "/api/auth",
    originCheck,
    createAuthRouter({
      jwtSecret: config.JWT_SECRET,
      isProduction,
      emailService,
      signupRateLimiter,
      loginRateLimiter,
      resendVerificationRateLimiter,
      forgotPasswordRateLimiter,
      resetPasswordRateLimiter,
    })
  );
  app.use(
    "/api/forms",
    originCheck,
    createFormsRouter({
      jwtSecret: config.JWT_SECRET,
      encryptionKey: config.encryptionKey,
      emailService,
      notifyEmailIpRateLimiter,
      notifyEmailUserRateLimiter,
    })
  );
  app.use(
    "/api/submissions",
    originCheck,
    createSubmissionsRouter({ jwtSecret: config.JWT_SECRET })
  );

  if (config.clientDistDir) {
    const distDir = path.resolve(config.clientDistDir);
    const indexHtmlPath = path.join(distDir, "index.html");

    app.use(express.static(distDir, { index: false }));

    app.use((req, res, next) => {
      if (
        (req.method === "GET" || req.method === "HEAD") &&
        !isApiOrSubmitPath(req.path)
      ) {
        res.sendFile(indexHtmlPath);
        return;
      }
      next();
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
