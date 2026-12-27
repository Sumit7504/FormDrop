import type { NextFunction, Request, Response } from "express";
import { AppError } from "../utils/errors";

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function createOriginCheck(allowedOrigin: string) {
  return function originCheck(
    req: Request,
    _res: Response,
    next: NextFunction
  ): void {
    if (!STATE_CHANGING_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }

    const origin = req.get("Origin");
    if (!origin || origin !== allowedOrigin) {
      next(new AppError(403, "INVALID_ORIGIN", "Request origin is not allowed"));
      return;
    }

    next();
  };
}
