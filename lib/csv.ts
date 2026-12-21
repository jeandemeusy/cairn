/** A plain number, which a spreadsheet reads as a number and not a formula. */
const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

/**
 * One CSV cell. Quoted when it holds a comma, quote or line break. A cell a
 * spreadsheet would read as a formula (it starts with `=`, `+`, `-`, `@`, a
 * tab or a carriage return, and is not a plain number) gets a leading `'`, so a value taken from the
 * data cannot run when the file is opened (OWASP, CSV injection).
 */
export function csvCell(text: string): string {
  const formula = /^[=+\-@\t\r]/.test(text) && !NUMBER.test(text);
  const safe = formula ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
