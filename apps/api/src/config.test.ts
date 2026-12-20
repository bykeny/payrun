import { describe, expect, it } from "vitest";
import { DEFAULT_DEV_JWT_SECRET, parseConfig } from "./config";

describe("parseConfig DEMO_RESET_ON_BOOT", () => {
  it("is off unless explicitly set to true", () => {
    expect(parseConfig({}).DEMO_RESET_ON_BOOT).toBe(false);
    expect(parseConfig({ DEMO_RESET_ON_BOOT: "false" }).DEMO_RESET_ON_BOOT).toBe(false);
    expect(parseConfig({ DEMO_RESET_ON_BOOT: "true" }).DEMO_RESET_ON_BOOT).toBe(true);
  });

  it("rejects values other than true/false", () => {
    expect(() => parseConfig({ DEMO_RESET_ON_BOOT: "yes" })).toThrow();
  });
});

describe("parseConfig JWT_SECRET production guard", () => {
  it("defaults JWT_SECRET in development and test when omitted", () => {
    expect(parseConfig({ NODE_ENV: "development" }).JWT_SECRET).toBe(
      DEFAULT_DEV_JWT_SECRET,
    );
    expect(parseConfig({ NODE_ENV: "test" }).JWT_SECRET).toBe(
      DEFAULT_DEV_JWT_SECRET,
    );
  });

  it("refuses to start in production when JWT_SECRET is missing, blank, or still default", () => {
    expect(() => parseConfig({ NODE_ENV: "production" })).toThrow(
      /JWT_SECRET must be set to a non-default value in production/,
    );
    expect(() =>
      parseConfig({ NODE_ENV: "production", JWT_SECRET: "   " }),
    ).toThrow(/JWT_SECRET must be set to a non-default value in production/);
    expect(() =>
      parseConfig({
        NODE_ENV: "production",
        JWT_SECRET: DEFAULT_DEV_JWT_SECRET,
      }),
    ).toThrow(/JWT_SECRET must be set to a non-default value in production/);
  });

  it("accepts a custom non-default JWT_SECRET in production", () => {
    const cfg = parseConfig({
      NODE_ENV: "production",
      JWT_SECRET: "a-strong-random-production-secret",
    });
    expect(cfg.NODE_ENV).toBe("production");
    expect(cfg.JWT_SECRET).toBe("a-strong-random-production-secret");
  });
});
