import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { createAuthRouter } from "./routes/auth";
import { createFormsRouter } from "./routes/forms";
import { healthRouter } from "./routes/health";
import { errorHandler } from "./middleware/errorHandler";
import { notFoundHandler } from "./middleware/notFound";
import { createOriginCheck } from "./middleware/originCheck";
import {
  createLoginRateLimiter,
  createSignupRateLimiter,
} from "./middleware/rateLimit";

export interface AppConfig {
  NODE_ENV: "development" | "test" | "production";
  APP_URL: string;
  JWT_SECRET: string;
}

export function createApp(config: AppConfig): express.Express {
  const app = express();
  const allowedOrigin = new URL(config.APP_URL).origin;
  const isProduction = config.NODE_ENV === "production";

  app.use(helmet());
  app.use(cookieParser());
  app.use(express.json({ limit: "100kb" }));

  const apiCors = cors({
    origin: allowedOrigin,
    credentials: true,
  });
  const originCheck = createOriginCheck(allowedOrigin);
  const signupRateLimiter = createSignupRateLimiter();
  const loginRateLimiter = createLoginRateLimiter();

  app.use("/api", apiCors);
  app.use("/api/health", healthRouter);
  app.use(
    "/api/auth",
    originCheck,
    createAuthRouter({
      jwtSecret: config.JWT_SECRET,
      isProduction,
      signupRateLimiter,
      loginRateLimiter,
    })
  );
  app.use(
    "/api/forms",
    originCheck,
    createFormsRouter({ jwtSecret: config.JWT_SECRET })
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
