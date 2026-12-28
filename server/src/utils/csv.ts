import type { SubmissionField } from "../models/Submission";

export const MAX_CSV_FIELD_COLUMNS = 100;
export const MAX_CSV_EXPORT_ROWS = 10_000;
const UTF8_BOM = "\uFEFF";
const FORMULA_PREFIX_REGEX = /^[=+\-@\t\r]/;

export interface CsvSubmissionRow {
  createdAt: Date;
  status: string;
  spamReason: string | null;
  read: boolean;
  data: SubmissionField[];
}

export function escapeCsvCell(raw: string): string {
  const safe = FORMULA_PREFIX_REGEX.test(raw) ? `'${raw}` : raw;
  if (
    safe.includes('"') ||
    safe.includes(",") ||
    safe.includes("\n") ||
    safe.includes("\r")
  ) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function formatFieldValue(value: string | string[]): string {
  return Array.isArray(value) ? value.join(", ") : value;
}

export function buildSubmissionsCsv(rows: CsvSubmissionRow[]): string {
  const fieldColumns: string[] = [];
  const fieldColumnSet = new Set<string>();
  let hasOverflowFields = false;

  for (const row of rows) {
    for (const field of row.data) {
      if (fieldColumnSet.has(field.name)) {
        continue;
      }
      if (fieldColumns.length < MAX_CSV_FIELD_COLUMNS) {
        fieldColumnSet.add(field.name);
        fieldColumns.push(field.name);
      } else {
        hasOverflowFields = true;
      }
    }
  }

  const headers = ["submittedAt", "status", "spamReason", "read", ...fieldColumns];
  if (hasOverflowFields) {
    headers.push("other");
  }

  const lines: string[] = [headers.map(escapeCsvCell).join(",")];

  for (const row of rows) {
    const valuesByName = new Map<string, string[]>();
    const overflowParts: string[] = [];

    for (const field of row.data) {
      const formatted = formatFieldValue(field.value);
      if (fieldColumnSet.has(field.name)) {
        const list = valuesByName.get(field.name) ?? [];
        list.push(formatted);
        valuesByName.set(field.name, list);
      } else {
        overflowParts.push(`${field.name}: ${formatted}`);
      }
    }

    const cells: string[] = [
      row.createdAt.toISOString(),
      row.status,
      row.spamReason ?? "",
      row.read ? "true" : "false",
    ];

    for (const col of fieldColumns) {
      const values = valuesByName.get(col);
      cells.push(values ? values.join(", ") : "");
    }

    if (hasOverflowFields) {
      cells.push(overflowParts.join("; "));
    }

    lines.push(cells.map(escapeCsvCell).join(","));
  }

  return `${UTF8_BOM}${lines.join("\r\n")}\r\n`;
}
