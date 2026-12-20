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

/** Reads a string field from a pg error, or from the error it wraps. */
function getPgErrorField(
  err: unknown,
  field: "code" | "constraint",
): string | undefined {
  if (typeof err !== "object" || err === null) {
    return undefined;
  }
  const direct = (err as Record<string, unknown>)[field];
  if (typeof direct === "string") {
    return direct;
  }
  const cause = (err as { cause?: unknown }).cause;
  if (typeof cause === "object" && cause !== null) {
    const causeValue = (cause as Record<string, unknown>)[field];
    if (typeof causeValue === "string") {
      return causeValue;
    }
  }
  return undefined;
}

/** User-facing messages for unique constraints (see db/schema.ts). */
const UNIQUE_VIOLATION_MESSAGES: Record<string, string> = {
  payroll_runs_client_period_unique:
    "A payroll run for this client and month already exists.",
  payroll_lines_run_employee_unique:
    "This employee is already on the payroll run.",
  employees_client_email_unique:
    "An employee with this email already exists for this client.",
  clients_name_unique: "A client with this name already exists.",
  countries_pkey: "A country with this code already exists.",
  users_email_unique: "A user with this email already exists.",
};

/** Errors raised by express.json() before a route runs. */
function getBodyParserErrorType(err: unknown): string | undefined {
  if (typeof err !== "object" || err === null) {
    return undefined;
  }
  const type = (err as { type?: unknown }).type;
  return typeof type === "string" ? type : undefined;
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
    // Surface the first problem in the message so UIs that only show
    // `message` still tell the user what to fix; `details` has all of them.
    const first = err.issues[0];
    const summary = first
      ? `: ${first.path.length > 0 ? `${first.path.join(".")}: ` : ""}${first.message}`
      : "";
    sendError(
      res,
      400,
      "VALIDATION_ERROR",
      `Validation failed${summary}`,
      err.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    );
    return;
  }

  const bodyErrorType = getBodyParserErrorType(err);
  if (bodyErrorType === "entity.parse.failed") {
    sendError(res, 400, "INVALID_JSON", "Request body is not valid JSON");
    return;
  }
  if (bodyErrorType === "entity.too.large") {
    sendError(res, 413, "PAYLOAD_TOO_LARGE", "Request body is too large");
    return;
  }

  const pgCode = getPgErrorField(err, "code");
  if (pgCode === "23505") {
    const constraint = getPgErrorField(err, "constraint");
    sendError(
      res,
      409,
      "ALREADY_EXISTS",
      (constraint && UNIQUE_VIOLATION_MESSAGES[constraint]) ??
        "Resource already exists",
    );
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
  if (pgCode === "22003") {
    // Validation caps amounts, so this is a backstop for numeric overflow.
    sendError(res, 400, "OUT_OF_RANGE", "A numeric value is out of range");
    return;
  }
  if (pgCode === "23514") {
    sendError(res, 400, "CONSTRAINT_VIOLATION", "Input violates data constraint");
    return;
  }

  console.error("Unhandled API error:", err);
  sendError(res, 500, "INTERNAL_ERROR", "Internal server error");
}
