/** The longest value a text variable keeps. */
export const MAX_VARIABLE_LENGTH = 500;

/** Keep text variables consistent whether they come from typing, links or views. */
export function normalizeVariableValue(
  variable:
    | { type: string; lowercase?: boolean; multiple?: boolean }
    | undefined,
  value: string | undefined,
): string | undefined {
  const written =
    variable?.type === 'text' && variable.lowercase
      ? value?.toLowerCase()
      : value;
  return variable?.multiple ? joinValues(splitValues(written)) : written;
}

/** The most values a variable that takes several keeps. */
export const MAX_VALUES = 50;

/**
 * The values of a variable that takes several, which travel as one text with
 * commas between them: in the address, saved views and embed links alike.
 */
export function splitValues(value: string | undefined): string[] {
  const values = (value ?? '')
    .split(',')
    .map((entry) => entry.trim().slice(0, MAX_VARIABLE_LENGTH))
    .filter(Boolean);
  return [...new Set(values)].slice(0, MAX_VALUES);
}

export function joinValues(values: string[]): string | undefined {
  return values.length ? values.join(',') : undefined;
}
