import 'server-only';

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { shadowedVariables } from './env-shadow';

/**
 * Logs one line naming each database variable whose value in the process
 * environment differs from `.env.local`, which Next then ignores for it.
 * Silent without a `.env.local`, as in a deployment. Never logs values.
 */
export async function warnShadowedEnv(): Promise<void> {
  let text: string;
  try {
    text = await readFile(path.join(process.cwd(), '.env.local'), 'utf8');
  } catch {
    return;
  }
  for (const name of shadowedVariables(text, process.env)) {
    console.warn(
      `${name} comes from the shell environment and differs from .env.local; the shell value wins. Unset it to use .env.local.`,
    );
  }
}
