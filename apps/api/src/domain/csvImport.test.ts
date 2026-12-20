import { describe, expect, it } from "vitest";
import {
  parseAndValidatePayrollCsv,
  type CsvClientEmployee,
} from "./csvImport";

const EMPLOYEES: CsvClientEmployee[] = [
  {
    id: "emp-ee",
    email: "liisa.magi@acmenordic.demo",
    countryCode: "EE",
    currency: "EUR",
    active: true,
  },
  {
    id: "emp-us",
    email: "jordan.taylor@acmenordic.demo",
    countryCode: "US",
    currency: "USD",
    active: true,
  },
  {
    id: "emp-inactive",
    email: "former@acmenordic.demo",
    countryCode: "EE",
    currency: "EUR",
    active: false,
  },
];

describe("parseAndValidatePayrollCsv", () => {
  it("parses valid CSV with BOM, CRLF, quoted commas/quotes, blank lines, and case-insensitive headers/emails", () => {
    const csv = [
      "\uFEFFEMPLOYEE_EMAIL,Gross_Amount,Notes",
      'LIISA.MAGI@acmenordic.demo,4500.50,"Q4 bonus, ""adjusted"""',
      "",
      "jordan.taylor@acmenordic.demo,6800,Regular pay",
      "   ",
    ].join("\r\n");

    const result = parseAndValidatePayrollCsv(csv, EMPLOYEES);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.lines).toEqual([
        {
          employeeId: "emp-ee",
          countryCode: "EE",
          currency: "EUR",
          grossCents: 450_050,
          employerCostCents: 152_117,
          notes: 'Q4 bonus, "adjusted"',
        },
        {
          employeeId: "emp-us",
          countryCode: "US",
          currency: "USD",
          grossCents: 680_000,
          employerCostCents: 52_020,
          notes: "Regular pay",
        },
      ]);
    }
  });

  it("supports omitting the optional notes column", () => {
    const csv = "employee_email,gross_amount\nliisa.magi@acmenordic.demo,4200\n";
    const result = parseAndValidatePayrollCsv(csv, EMPLOYEES);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.lines[0]?.notes).toBeNull();
      expect(result.lines[0]?.grossCents).toBe(420_000);
    }
  });

  it("reports empty file, missing required headers, and zero data rows", () => {
    expect(parseAndValidatePayrollCsv("   \n  ", EMPLOYEES)).toEqual({
      ok: false,
      errors: [{ row: 1, field: "file", message: "CSV file is empty" }],
    });

    const missingHeaders = parseAndValidatePayrollCsv("email,amount\na,1", EMPLOYEES);
    expect(missingHeaders.ok).toBe(false);
    if (!missingHeaders.ok) {
      expect(missingHeaders.errors).toHaveLength(2);
      expect(missingHeaders.errors.every((e) => e.field === "header")).toBe(
        true,
      );
    }

    expect(
      parseAndValidatePayrollCsv("employee_email,gross_amount\n", EMPLOYEES),
    ).toEqual({
      ok: false,
      errors: [
        {
          row: 1,
          field: "file",
          message: "CSV must contain at least one employee row",
        },
      ],
    });
  });

  it("reports unclosed quotes cleanly", () => {
    const csv = 'employee_email,gross_amount,notes\nliisa.magi@acmenordic.demo,4200,"oops';
    const result = parseAndValidatePayrollCsv(csv, EMPLOYEES);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]?.field).toBe("file");
    }
  });

  it("collects all row-level errors across rows with exact 1-based spreadsheet row numbers", () => {
    const csv = [
      "employee_email,gross_amount,notes",
      "liisa.magi@acmenordic.demo,4200.00,ok",
      "",
      "unknown@acmenordic.demo,-100.00,bad",
      "former@acmenordic.demo,123.456,inactive and 3 decimals",
      `liisa.magi@acmenordic.demo,abc,${"x".repeat(501)}`,
      ",4200.00,missing email",
      "jordan.taylor@acmenordic.demo,,missing gross",
    ].join("\n");

    const result = parseAndValidatePayrollCsv(csv, EMPLOYEES);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual([
        {
          row: 4,
          field: "employee_email",
          message: 'Unknown employee "unknown@acmenordic.demo" for this client',
        },
        {
          row: 4,
          field: "gross_amount",
          message:
            "gross_amount must be a non-negative number with up to 2 decimal places",
        },
        {
          row: 5,
          field: "employee_email",
          message: 'Employee "former@acmenordic.demo" is inactive',
        },
        {
          row: 5,
          field: "gross_amount",
          message:
            "gross_amount must be a non-negative number with up to 2 decimal places",
        },
        {
          row: 6,
          field: "employee_email",
          message: "Duplicate employee in CSV (first seen on row 2)",
        },
        {
          row: 6,
          field: "gross_amount",
          message:
            "gross_amount must be a non-negative number with up to 2 decimal places",
        },
        {
          row: 6,
          field: "notes",
          message: "notes must be 500 characters or fewer",
        },
        {
          row: 7,
          field: "employee_email",
          message: "employee_email is required",
        },
        {
          row: 8,
          field: "gross_amount",
          message: "gross_amount is required",
        },
      ]);
    }
  });

  it("accepts the maximum amount and rejects anything above it", () => {
    const atMax = parseAndValidatePayrollCsv(
      "employee_email,gross_amount\nliisa.magi@acmenordic.demo,1000000000.00",
      EMPLOYEES,
    );
    expect(atMax.ok).toBe(true);

    const aboveMax = parseAndValidatePayrollCsv(
      "employee_email,gross_amount\nliisa.magi@acmenordic.demo,1000000000.01",
      EMPLOYEES,
    );
    expect(aboveMax).toEqual({
      ok: false,
      errors: [
        {
          row: 2,
          field: "gross_amount",
          message: "gross_amount must be at most 1000000000.00",
        },
      ],
    });
  });
});
