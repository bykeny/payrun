import { calculateEmployerCostCents, MAX_AMOUNT_CENTS } from "./countryRules";

export interface CsvRowError {
  row: number;
  field: string;
  message: string;
}

export interface CsvClientEmployee {
  id: string;
  email: string;
  countryCode: string;
  currency: string;
  active: boolean;
}

export interface ValidatedCsvLine {
  employeeId: string;
  countryCode: string;
  currency: string;
  grossCents: number;
  employerCostCents: number;
  notes: string | null;
}

export type CsvImportResult =
  | { ok: true; lines: ValidatedCsvLine[] }
  | { ok: false; errors: CsvRowError[] };

interface ParsedCsvRow {
  rowNumber: number;
  cells: string[];
}

function parseCsvRows(input: string): {
  rows: ParsedCsvRow[];
  parseError?: CsvRowError;
} {
  const text = input.replace(/^\uFEFF/, "");
  const rows: ParsedCsvRow[] = [];

  let currentRow: string[] = [];
  let currentCell = "";
  let inQuotes = false;
  let rowNumber = 1;
  let currentRowStart = 1;

  const finishRow = () => {
    currentRow.push(currentCell);
    const isBlank = currentRow.every((cell) => cell.trim().length === 0);
    if (!isBlank) {
      rows.push({ rowNumber: currentRowStart, cells: currentRow });
    }
    currentRow = [];
    currentCell = "";
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"') {
        if (next === '"') {
          currentCell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === "\n") {
          rowNumber += 1;
        } else if (ch === "\r") {
          rowNumber += 1;
          if (next === "\n") {
            i += 1;
          }
          currentCell += "\n";
          continue;
        }
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"') {
      if (currentCell.length === 0) {
        inQuotes = true;
      } else {
        return {
          rows,
          parseError: {
            row: currentRowStart,
            field: "file",
            message: "Unexpected quote character inside unquoted field",
          },
        };
      }
    } else if (ch === ",") {
      currentRow.push(currentCell);
      currentCell = "";
    } else if (ch === "\r") {
      if (next === "\n") {
        i += 1;
      }
      finishRow();
      rowNumber += 1;
      currentRowStart = rowNumber;
    } else if (ch === "\n") {
      finishRow();
      rowNumber += 1;
      currentRowStart = rowNumber;
    } else {
      currentCell += ch;
    }
  }

  if (inQuotes) {
    return {
      rows,
      parseError: {
        row: currentRowStart,
        field: "file",
        message: "Unclosed quoted field in CSV",
      },
    };
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    finishRow();
  }

  return { rows };
}

function parseGrossToCents(raw: string): number | null {
  const cleaned = raw.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) {
    return null;
  }
  const cents = Math.round(Number(cleaned) * 100);
  if (!Number.isSafeInteger(cents) || cents < 0) {
    return null;
  }
  return cents;
}

export function parseAndValidatePayrollCsv(
  csvText: string,
  clientEmployees: ReadonlyArray<CsvClientEmployee>,
): CsvImportResult {
  const { rows, parseError } = parseCsvRows(csvText);

  if (parseError) {
    return { ok: false, errors: [parseError] };
  }

  const headerRow = rows[0];
  if (!headerRow) {
    return {
      ok: false,
      errors: [
        {
          row: 1,
          field: "file",
          message: "CSV file is empty",
        },
      ],
    };
  }

  const headers = headerRow.cells.map((h) => h.trim().toLowerCase());
  const emailIdx = headers.indexOf("employee_email");
  const grossIdx = headers.indexOf("gross_amount");
  const notesIdx = headers.indexOf("notes");

  const errors: CsvRowError[] = [];

  if (emailIdx === -1) {
    errors.push({
      row: headerRow.rowNumber,
      field: "header",
      message: 'Missing required column "employee_email"',
    });
  }
  if (grossIdx === -1) {
    errors.push({
      row: headerRow.rowNumber,
      field: "header",
      message: 'Missing required column "gross_amount"',
    });
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const dataRows = rows.slice(1);
  if (dataRows.length === 0) {
    return {
      ok: false,
      errors: [
        {
          row: 1,
          field: "file",
          message: "CSV must contain at least one employee row",
        },
      ],
    };
  }

  const employeeByEmail = new Map<string, CsvClientEmployee>();
  for (const emp of clientEmployees) {
    employeeByEmail.set(emp.email.trim().toLowerCase(), emp);
  }

  const seenEmails = new Map<string, number>();
  const lines: ValidatedCsvLine[] = [];

  for (const dataRow of dataRows) {
    const rawEmail = (dataRow.cells[emailIdx] ?? "").trim();
    const normalizedEmail = rawEmail.toLowerCase();
    const rawGross = (dataRow.cells[grossIdx] ?? "").trim();
    const rawNotes = notesIdx >= 0 ? (dataRow.cells[notesIdx] ?? "").trim() : "";

    let rowEmployee: CsvClientEmployee | undefined;
    let rowValid = true;

    if (!rawEmail) {
      errors.push({
        row: dataRow.rowNumber,
        field: "employee_email",
        message: "employee_email is required",
      });
      rowValid = false;
    } else {
      const existingRow = seenEmails.get(normalizedEmail);
      if (existingRow !== undefined) {
        errors.push({
          row: dataRow.rowNumber,
          field: "employee_email",
          message: `Duplicate employee in CSV (first seen on row ${existingRow})`,
        });
        rowValid = false;
      } else {
        seenEmails.set(normalizedEmail, dataRow.rowNumber);
        const emp = employeeByEmail.get(normalizedEmail);
        if (!emp) {
          errors.push({
            row: dataRow.rowNumber,
            field: "employee_email",
            message: `Unknown employee "${rawEmail}" for this client`,
          });
          rowValid = false;
        } else if (!emp.active) {
          errors.push({
            row: dataRow.rowNumber,
            field: "employee_email",
            message: `Employee "${rawEmail}" is inactive`,
          });
          rowValid = false;
        } else {
          rowEmployee = emp;
        }
      }
    }

    let grossCents: number | null = null;
    if (!rawGross) {
      errors.push({
        row: dataRow.rowNumber,
        field: "gross_amount",
        message: "gross_amount is required",
      });
      rowValid = false;
    } else {
      grossCents = parseGrossToCents(rawGross);
      if (grossCents === null) {
        errors.push({
          row: dataRow.rowNumber,
          field: "gross_amount",
          message:
            "gross_amount must be a non-negative number with up to 2 decimal places",
        });
        rowValid = false;
      } else if (grossCents > MAX_AMOUNT_CENTS) {
        errors.push({
          row: dataRow.rowNumber,
          field: "gross_amount",
          message: "gross_amount must be at most 1000000000.00",
        });
        grossCents = null;
        rowValid = false;
      }
    }

    if (rawNotes.length > 500) {
      errors.push({
        row: dataRow.rowNumber,
        field: "notes",
        message: "notes must be 500 characters or fewer",
      });
      rowValid = false;
    }

    if (rowValid && rowEmployee && grossCents !== null) {
      lines.push({
        employeeId: rowEmployee.id,
        countryCode: rowEmployee.countryCode,
        currency: rowEmployee.currency,
        grossCents,
        employerCostCents: calculateEmployerCostCents(
          rowEmployee.countryCode,
          grossCents,
        ),
        notes: rawNotes.length > 0 ? rawNotes : null,
      });
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, lines };
}
