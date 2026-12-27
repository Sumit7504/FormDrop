import type { NextFunction, Request, Response } from "express";
import { AppError } from "../utils/errors";

interface BodyParserError extends Error {
  status?: number;
  statusCode?: number;
  type?: string;
}

function isBodyParserError(err: unknown): err is BodyParserError {
  return typeof err === "object" && err !== null;
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
      },
    });
    return;
  }

  if (isBodyParserError(err)) {
    const status = err.status ?? err.statusCode;

    if (err.type === "entity.parse.failed" || (err instanceof SyntaxError && status === 400)) {
      res.status(400).json({
        error: {
          code: "INVALID_JSON",
          message: "Request body contains invalid JSON",
        },
      });
      return;
    }

    if (err.type === "entity.too.large" || status === 413) {
      res.status(413).json({
        error: {
          code: "PAYLOAD_TOO_LARGE",
          message: "Request body is too large",
        },
      });
      return;
    }
  }

  if (process.env.NODE_ENV !== "production") {
    const message = err instanceof Error ? err.message : "Unknown error";
    console.error("Unhandled error:", message);
  } else {
    console.error("Unhandled server error");
  }

  res.status(500).json({
    error: {
      code: "INTERNAL_ERROR",
      message: "Internal server error",
    },
  });
}
