import { describe, expect, it } from "vitest";
import {
  calculateEmployerCostCents,
  computePayDate,
  DEFAULT_EMPLOYER_RATE_BPS,
  getCountryRule,
  isSupportedCurrency,
  normalizePeriodMonth,
  summarizeTotalsByCurrency,
} from "./countryRules";

describe("countryRules", () => {
  describe("getCountryRule", () => {
    it("returns configured rules for EE, SG, PH, and US", () => {
      expect(getCountryRule("EE")).toMatchObject({
        countryCode: "EE",
        currency: "EUR",
        employerRateBps: 3380,
        isDefault: false,
      });
      expect(getCountryRule("sg")).toMatchObject({
        countryCode: "SG",
        currency: "SGD",
        employerRateBps: 1700,
        isDefault: false,
      });
      expect(getCountryRule(" PH ")).toMatchObject({
        countryCode: "PH",
        currency: "PHP",
        employerRateBps: 1150,
        isDefault: false,
      });
      expect(getCountryRule("us")).toMatchObject({
        countryCode: "US",
        currency: "USD",
        employerRateBps: 765,
        isDefault: false,
      });
    });

    it("falls back to default 15% rule for unknown countries", () => {
      expect(getCountryRule("de")).toMatchObject({
        countryCode: "DE",
        employerRateBps: DEFAULT_EMPLOYER_RATE_BPS,
        isDefault: true,
      });
    });
  });

  describe("calculateEmployerCostCents", () => {
    it("calculates exact and rounded integer minor units per country", () => {
      expect(calculateEmployerCostCents("EE", 420_000)).toBe(141_960);
      expect(calculateEmployerCostCents("SG", 750_000)).toBe(127_500);
      expect(calculateEmployerCostCents("PH", 12_000_000)).toBe(1_380_000);
      expect(calculateEmployerCostCents("US", 680_000)).toBe(52_020);
      // 101 * 765 / 10000 = 7.7265 -> rounds to 8
      expect(calculateEmployerCostCents("US", 101)).toBe(8);
    });

    it("handles zero gross salary and unknown fallback country", () => {
      expect(calculateEmployerCostCents("EE", 0)).toBe(0);
      expect(calculateEmployerCostCents("DE", 100_000)).toBe(15_000);
    });

    it("throws RangeError for negative or non-integer cents", () => {
      expect(() => calculateEmployerCostCents("EE", -1)).toThrow(RangeError);
      expect(() => calculateEmployerCostCents("EE", 100.5)).toThrow(RangeError);
      expect(() => calculateEmployerCostCents("EE", Number.NaN)).toThrow(
        RangeError,
      );
    });
  });

  describe("summarizeTotalsByCurrency", () => {
    it("aggregates gross, employer cost, total, and line count sorted by currency", () => {
      const totals = summarizeTotalsByCurrency([
        { currency: "USD", grossCents: 680_000, employerCostCents: 52_020 },
        { currency: "eur", grossCents: 420_000, employerCostCents: 141_960 },
        { currency: "EUR", grossCents: 550_000, employerCostCents: 185_900 },
      ]);

      expect(totals).toEqual([
        {
          currency: "EUR",
          grossCents: 970_000,
          employerCostCents: 327_860,
          totalCents: 1_297_860,
          lineCount: 2,
        },
        {
          currency: "USD",
          grossCents: 680_000,
          employerCostCents: 52_020,
          totalCents: 732_020,
          lineCount: 1,
        },
      ]);
    });

    it("returns an empty array when given no lines", () => {
      expect(summarizeTotalsByCurrency([])).toEqual([]);
    });
  });

  describe("normalizePeriodMonth & computePayDate", () => {
    it("normalizes YYYY-MM and YYYY-MM-01 to first of month", () => {
      expect(normalizePeriodMonth("2026-12")).toBe("2026-12-01");
      expect(normalizePeriodMonth(" 2026-01-01 ")).toBe("2026-01-01");
    });

    it("throws on invalid periodMonth strings", () => {
      expect(() => normalizePeriodMonth("2026-13")).toThrow();
      expect(() => normalizePeriodMonth("2026-00")).toThrow();
      expect(() => normalizePeriodMonth("2026-12-15")).toThrow();
      expect(() => normalizePeriodMonth("not-a-date")).toThrow();
    });

    it("computes payDate using periodMonth and payDay 1..28", () => {
      expect(computePayDate("2026-02", 28)).toBe("2026-02-28");
      expect(computePayDate("2026-12-01", 5)).toBe("2026-12-05");
    });

    it("throws RangeError when payDay is outside 1..28 or non-integer", () => {
      expect(() => computePayDate("2026-12", 0)).toThrow(RangeError);
      expect(() => computePayDate("2026-12", 29)).toThrow(RangeError);
      expect(() => computePayDate("2026-12", 15.5)).toThrow(RangeError);
    });
  });

  describe("isSupportedCurrency", () => {
    it("accepts currencies with 2 decimal places", () => {
      for (const code of ["EUR", "USD", "SGD", "PHP", "gbp"]) {
        expect(isSupportedCurrency(code)).toBe(true);
      }
    });

    it("rejects currencies whose minor unit is not 1/100", () => {
      expect(isSupportedCurrency("JPY")).toBe(false); // 0 decimals
      expect(isSupportedCurrency("KWD")).toBe(false); // 3 decimals
      expect(isSupportedCurrency("not a code")).toBe(false);
    });
  });
});
