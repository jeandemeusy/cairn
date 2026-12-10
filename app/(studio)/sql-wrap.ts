/**
 * Soft wrapping in the SQL editor.
 *
 * The editor is monospace and, when it wraps, breaks a line after exactly
 * `charsPerRow` characters (`word-break: break-all` with `break-spaces`), so the
 * rows a line takes and the cell the caret sits in follow from lengths alone,
 * with nothing to measure per line. Without wrapping (`charsPerRow` null) every
 * line is one row and a column is a column.
 */

/** How many characters fit in a row of `width` pixels, or null when not wrapping. */
export function charsPerRow(
  wrap: boolean,
  width: number | null,
  charWidth: number,
): number | null {
  if (!wrap || width === null || width <= 0 || charWidth <= 0) return null;
  return Math.max(1, Math.floor(width / charWidth));
}

/** The rows each logical line of `value` takes. */
export function rowsPerLine(value: string, perRow: number | null): number[] {
  return value
    .split('\n')
    .map((line) => (perRow === null ? 1 : Math.max(1, Math.ceil(line.length / perRow))));
}

/** The row (counted from the top of the text) and the column in it of `caret`. */
export function caretCell(
  value: string,
  caret: number,
  perRow: number | null,
): { row: number; column: number } {
  const before = value.slice(0, caret).split('\n');
  const column = before[before.length - 1].length;
  const above = rowsPerLine(before.slice(0, -1).join('\n'), perRow);
  // `''.split('\n')` is one empty line: it stands for "no lines above".
  const rowsAbove = before.length === 1 ? 0 : above.reduce((sum, rows) => sum + rows, 0);
  if (perRow === null) return { row: before.length - 1, column };
  return { row: rowsAbove + Math.floor(column / perRow), column: column % perRow };
}
