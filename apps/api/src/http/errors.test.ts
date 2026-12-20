import type { NextFunction, Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { errorMiddleware } from "./errors";

function run(err: unknown) {
  const res = {
    statusCode: 0,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
  };
  errorMiddleware(
    err,
    {} as Request,
    res as unknown as Response,
    (() => undefined) as NextFunction,
  );
  return res as { statusCode: number; body: { error: { code: string; message: string } } };
}

describe("errorMiddleware", () => {
  it("maps malformed JSON bodies to 400 INVALID_JSON", () => {
    const res = run(Object.assign(new SyntaxError("Unexpected token"), { type: "entity.parse.failed", status: 400 }));
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe("INVALID_JSON");
  });

  it("maps oversized bodies to 413 PAYLOAD_TOO_LARGE", () => {
    const res = run(Object.assign(new Error("request entity too large"), { type: "entity.too.large", status: 413 }));
    expect(res.statusCode).toBe(413);
    expect(res.body.error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("maps Postgres numeric overflow (22003) to 400 OUT_OF_RANGE", () => {
    const res = run(Object.assign(new Error("out of range"), { code: "22003" }));
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe("OUT_OF_RANGE");
  });

  it("names the duplicate for known unique constraints, also when the pg error is wrapped", () => {
    const pgError = { code: "23505", constraint: "payroll_runs_client_period_unique" };
    const res = run(Object.assign(new Error("query failed"), { cause: pgError }));
    expect(res.statusCode).toBe(409);
    expect(res.body.error).toEqual({
      code: "ALREADY_EXISTS",
      message: "A payroll run for this client and month already exists.",
    });
  });

  it("falls back to a generic duplicate message for unknown constraints", () => {
    const res = run(Object.assign(new Error("dup"), { code: "23505", constraint: "something_else" }));
    expect(res.statusCode).toBe(409);
    expect(res.body.error.message).toBe("Resource already exists");
  });

  it("puts the first validation issue in the message", () => {
    const parsed = z.object({ payDay: z.number().max(28) }).safeParse({ payDay: 31 });
    expect(parsed.success).toBe(false);
    const res = run(parsed.error);
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.message).toMatch(/^Validation failed: payDay: /);
  });

  it("still returns 500 for unknown errors", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = run(new Error("boom"));
    expect(res.statusCode).toBe(500);
    expect(res.body.error.code).toBe("INTERNAL_ERROR");
    spy.mockRestore();
  });
});
