export const CSV_CONTENT_TYPE = "text/csv; charset=utf-8";

const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const FORMULA_PREFIX_CHARS = new Set(["=", "+", "-", "@", "\t", "\r"]);
const SAFE_CSV_FILENAME_RE = /^[A-Za-z0-9._-]+\.csv$/;

/**
 * Neutralizes spreadsheet formula injection (OWASP A05):
 * any cell whose first character is `=`, `+`, `-`, `@`, tab (`\t`), or CR (`\r`)
 * gets a leading single quote (`'`). Only the first character counts.
 */
export function guardCsvFormula(value: string): string {
  const first = value[0];
  if (first !== undefined && FORMULA_PREFIX_CHARS.has(first)) {
    return `'${value}`;
  }
  return value;
}

/**
 * Applies RFC 4180 quoting: cells containing `,`, `"`, CR, or LF are wrapped
 * in double quotes with inner `"` doubled.
 */
export function quoteCsvCell(value: string): string {
  if (/[,"\r\n]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

export function formatCsvCell(value: string): string {
  return quoteCsvCell(guardCsvFormula(value));
}

/**
 * Serializes a header row and data rows into a UTF-8 CSV buffer prefixed with a BOM
 * (`EF BB BF`) and terminated with CRLF on every row including the last.
 */
export function buildCsvBuffer(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): Buffer {
  const lines = [
    headers.map(formatCsvCell).join(","),
    ...rows.map((row) => row.map(formatCsvCell).join(",")),
  ];
  const body = `${lines.join("\r\n")}\r\n`;
  return Buffer.concat([UTF8_BOM, Buffer.from(body, "utf8")]);
}

/**
 * Builds a Content-Disposition attachment header from a safe ASCII filename only
 * (fixed words + IDs, never user-supplied text).
 */
export function buildCsvContentDisposition(filename: string): string {
  if (!SAFE_CSV_FILENAME_RE.test(filename)) {
    throw new Error(`Unsafe CSV filename: ${filename}`);
  }
  return `attachment; filename="${filename}"`;
}
