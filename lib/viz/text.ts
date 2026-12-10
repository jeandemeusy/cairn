/**
 * Any value as text: strings as they are, numbers and booleans printed,
 * nothing as empty, and structures as JSON rather than "[object Object]".
 */
export function asText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    return String(value);
  }
  if (value === null || value === undefined) return '';
  return JSON.stringify(value);
}

/**
 * The rows with a cell that contains `needle`, ignoring case and the spaces around
 * it. A cell is matched as `asText` prints it, which is the value, not the
 * thousands separators or units a table may draw around it; a null cell matches
 * nothing.
 */
export function filterRows(rows: unknown[][], needle: string): unknown[][] {
  const term = needle.trim().toLowerCase();
  if (!term) return rows;
  return rows.filter((row) =>
    row.some((cell) => asText(cell).toLowerCase().includes(term)),
  );
}
