import { builtinFragment, builtinId } from '../lib/query/builtin';
import type { FragmentSource } from '../lib/query/compile';

/** A built-in fragment as the compiler takes it, for tests without a store. */
export function builtinSource(slug: string): FragmentSource | null {
  const builtin = builtinFragment(slug);
  return builtin
    ? {
        slug,
        versionId: builtinId(builtin),
        sql: builtin.sql,
        parameters: [],
        refreshSeconds: null,
      }
    : null;
}
