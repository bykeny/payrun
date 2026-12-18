import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function sendError(
  res: Response,
  statusCode: number,
  code: string,
  message: string,
  details?: unknown,
): Response {
  return res.status(statusCode).json({
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
  });
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void fn(req, res, next).catch(next);
  };
}

function getPgErrorCode(err: unknown): string | undefined {
  if (typeof err !== "object" || err === null) {
    return undefined;
  }
  const direct = (err as { code?: unknown }).code;
  if (typeof direct === "string") {
    return direct;
  }
  const cause = (err as { cause?: unknown }).cause;
  if (typeof cause === "object" && cause !== null) {
    const causeCode = (cause as { code?: unknown }).code;
    if (typeof causeCode === "string") {
      return causeCode;
    }
  }
  return undefined;
}

export function errorMiddleware(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    sendError(res, err.statusCode, err.code, err.message, err.details);
    return;
  }

  if (err instanceof ZodError) {
    sendError(
      res,
      400,
      "VALIDATION_ERROR",
      "Validation failed",
      err.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    );
    return;
  }

  const pgCode = getPgErrorCode(err);
  if (pgCode === "23505") {
    sendError(res, 409, "CONFLICT", "Resource already exists");
    return;
  }
  if (pgCode === "23503") {
    sendError(res, 400, "INVALID_REFERENCE", "Referenced resource does not exist");
    return;
  }
  if (pgCode === "22P02") {
    sendError(res, 400, "INVALID_INPUT", "Invalid identifier or input syntax");
    return;
  }
  if (pgCode === "23514") {
    sendError(res, 400, "CONSTRAINT_VIOLATION", "Input violates data constraint");
    return;
  }

  console.error("Unhandled API error:", err);
  sendError(res, 500, "INTERNAL_ERROR", "Internal server error");
}
