/**
 * One CSV cell. Quoted when it holds a comma, quote or line break. A cell a
 * spreadsheet would read as a formula (it starts with `=`, `+`, `-`, `@`, a
 * tab or a carriage return) gets a leading `'`, so a value taken from the
 * data cannot run when the file is opened (OWASP, CSV injection).
 */
export function csvCell(text: string): string {
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
