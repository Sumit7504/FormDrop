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
}

export function createApp(config: AppConfig): express.Express {
  const app = express();
  const allowedOrigin = new URL(config.APP_URL).origin;
  const isProduction = config.NODE_ENV === "production";
  const emailService = config.emailSender
    ? createEmailService(config.emailSender, config.APP_URL)
    : undefined;

  app.use(helmet());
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

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
