/**
 * Illustrative employer payroll cost rules by country.
 *
 * IMPORTANT: These rates are simplified, illustrative figures for demo
 * estimation only. They do not represent real statutory tax, social security,
 * or payroll compliance advice for any jurisdiction.
 */

export interface CountryRule {
  countryCode: string;
  currency: string;
  employerRateBps: number;
  label: string;
  isDefault: boolean;
}

export interface CurrencyTotal {
  currency: string;
  grossCents: number;
  employerCostCents: number;
  totalCents: number;
  lineCount: number;
}

export const DEFAULT_EMPLOYER_RATE_BPS = 1500;

/**
 * Upper bound for any single amount (gross salary, line gross): 1,000,000,000.00
 * in minor units. Far above any real monthly salary, and low enough that
 * employer cost and per-currency totals stay well inside
 * Number.MAX_SAFE_INTEGER, so integer maths never loses precision.
 */
export const MAX_AMOUNT_CENTS = 100_000_000_000;

/**
 * Amounts are stored in minor units and the app assumes 1 major unit = 100
 * minor units (parsing, formatting, CSV). Only currencies with exactly two
 * decimal places are therefore accepted (EUR, USD, SGD, PHP… but not JPY or
 * KWD). Uses the runtime's ISO 4217 data via Intl.
 */
export function currencyMinorUnitDigits(currency: string): number | null {
  try {
    return new Intl.NumberFormat("en", {
      style: "currency",
      currency: currency.trim().toUpperCase(),
    }).resolvedOptions().maximumFractionDigits ?? null;
  } catch {
    return null;
  }
}

export function isSupportedCurrency(currency: string): boolean {
  return currencyMinorUnitDigits(currency) === 2;
}

export const COUNTRY_RULES: Readonly<
  Record<string, Omit<CountryRule, "isDefault">>
> = {
  EE: {
    countryCode: "EE",
    currency: "EUR",
    employerRateBps: 3380,
    label: "Illustrative social + unemployment contribution (33.8%)",
  },
  SG: {
    countryCode: "SG",
    currency: "SGD",
    employerRateBps: 1700,
    label: "Illustrative employer CPF contribution (17.0%)",
  },
  PH: {
    countryCode: "PH",
    currency: "PHP",
    employerRateBps: 1150,
    label: "Illustrative SSS + PhilHealth + Pag-IBIG estimate (11.5%)",
  },
  US: {
    countryCode: "US",
    currency: "USD",
    employerRateBps: 765,
    label: "Illustrative employer FICA estimate (7.65%)",
  },
};

export function getCountryRule(countryCode: string): CountryRule {
  const normalized = countryCode.trim().toUpperCase();
  const known = COUNTRY_RULES[normalized];

  if (known) {
    return { ...known, isDefault: false };
  }

  return {
    countryCode: normalized,
    currency: "USD",
    employerRateBps: DEFAULT_EMPLOYER_RATE_BPS,
    label: "Illustrative default employer cost estimate (15.0%)",
    isDefault: true,
  };
}

export function calculateEmployerCostCents(
  countryCode: string,
  grossCents: number,
): number {
  if (!Number.isSafeInteger(grossCents) || grossCents < 0) {
    throw new RangeError(
      "grossCents must be a non-negative safe integer (minor currency units).",
    );
  }

  const rule = getCountryRule(countryCode);
  return Math.round((grossCents * rule.employerRateBps) / 10_000);
}

export function summarizeTotalsByCurrency(
  lines: ReadonlyArray<{
    currency: string;
    grossCents: number;
    employerCostCents: number;
  }>,
): CurrencyTotal[] {
  const grouped = new Map<string, CurrencyTotal>();

  for (const line of lines) {
    const currency = line.currency.trim().toUpperCase();
    const existing = grouped.get(currency);

    if (existing) {
      existing.grossCents += line.grossCents;
      existing.employerCostCents += line.employerCostCents;
      existing.totalCents += line.grossCents + line.employerCostCents;
      existing.lineCount += 1;
    } else {
      grouped.set(currency, {
        currency,
        grossCents: line.grossCents,
        employerCostCents: line.employerCostCents,
        totalCents: line.grossCents + line.employerCostCents,
        lineCount: 1,
      });
    }
  }

  return Array.from(grouped.values()).sort((a, b) =>
    a.currency.localeCompare(b.currency),
  );
}

export function normalizePeriodMonth(input: string): string {
  const trimmed = input.trim();
  const match = /^(\d{4})-(\d{2})(?:-01)?$/.exec(trimmed);

  if (!match) {
    throw new Error(
      `Invalid periodMonth "${input}". Expected YYYY-MM or YYYY-MM-01.`,
    );
  }

  const year = match[1];
  const monthNum = Number(match[2]);

  if (monthNum < 1 || monthNum > 12) {
    throw new Error(
      `Invalid month in periodMonth "${input}". Expected 01..12.`,
    );
  }

  return `${year}-${String(monthNum).padStart(2, "0")}-01`;
}

export function computePayDate(periodMonth: string, payDay: number): string {
  if (!Number.isInteger(payDay) || payDay < 1 || payDay > 28) {
    throw new RangeError(
      `Invalid payDay "${payDay}". Expected an integer between 1 and 28.`,
    );
  }

  const normalized = normalizePeriodMonth(periodMonth);
  const yearMonth = normalized.slice(0, 7);
  return `${yearMonth}-${String(payDay).padStart(2, "0")}`;
}
