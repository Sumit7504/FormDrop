import type { NextFunction, Request, Response } from "express";
import { Types } from "mongoose";
import { User, toPublicUser, type PublicUser } from "../models/User";
import { AppError } from "../utils/errors";
import { SESSION_COOKIE_NAME, verifySessionToken } from "../utils/jwt";

declare global {
  namespace Express {
    interface Request {
      user?: PublicUser;
    }
  }
}

export function createRequireAuth(jwtSecret: string) {
  return async function requireAuth(
    req: Request,
    _res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const cookies: Record<string, unknown> = req.cookies ?? {};
      const token = cookies[SESSION_COOKIE_NAME];
      if (typeof token !== "string" || token.length === 0) {
        next(new AppError(401, "UNAUTHENTICATED", "Authentication required"));
        return;
      }

      const payload = verifySessionToken(token, jwtSecret);
      if (!payload || !Types.ObjectId.isValid(payload.sub)) {
        next(new AppError(401, "UNAUTHENTICATED", "Authentication required"));
        return;
      }

      const user = await User.findById(payload.sub).exec();
      if (!user || user.tokenVersion !== payload.tokenVersion) {
        next(new AppError(401, "UNAUTHENTICATED", "Authentication required"));
        return;
      }

      req.user = toPublicUser(user);
      next();
    } catch (err) {
      next(err);
    }
  };
}
