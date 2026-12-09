/**
 * Finds database settings that come from the shell rather than `.env.local`.
 *
 * Next never lets `.env.local` override a variable already in the process
 * environment, so a stray `APP_DATABASE_URL` exported in a shell silently
 * points the app at another database. This names the variables whose value in
 * the process differs from the one in the file; it never returns values.
 */

export const DATABASE_VARIABLES = [
  'APP_DATABASE_URL',
  'APP_CHARTS_DATABASE_URL',
  'APP_FRAGMENTS_DATABASE_URL',
  'DATA_SOURCES',
] as const;

function unquote(value: string): string {
  const quote = value[0];
  if ((quote === "'" || quote === '"') && value.endsWith(quote)) {
    return value.slice(1, -1);
  }
  return value;
}

/** `NAME=value` lines of a dotenv file; comments and blank lines are skipped. */
function parseDotenv(text: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const match =
      /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) values.set(match[1], unquote(match[2]));
  }
  return values;
}

export function shadowedVariables(
  dotenv: string,
  env: Record<string, string | undefined>,
  names: readonly string[] = DATABASE_VARIABLES,
): string[] {
  const file = parseDotenv(dotenv);
  return names.filter((name) => {
    const fromFile = file.get(name);
    // A `$` is expanded by Next's loader, so the raw text cannot be compared.
    if (fromFile === undefined || fromFile.includes('$')) return false;
    return (env[name] ?? '').trim() !== fromFile.trim();
  });
}
