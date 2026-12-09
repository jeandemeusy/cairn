import type { Role } from './session';

/**
 * Who a request is for, as far as what it may see goes.
 *
 * `public` is anyone, signed in or not: public content only. `member` is a
 * signed-in viewer, who also sees private and unlisted content. `editor` is an
 * editor or admin, who sees everything, archived content and the detail of
 * failures included.
 */
export type Audience = 'public' | 'member' | 'editor';

export function audienceOf(role: Role | null | undefined): Audience {
  if (!role) return 'public';
  return role === 'viewer' ? 'member' : 'editor';
}

/** Private and unlisted content, which is not for the public. */
export function seesPrivate(audience: Audience): boolean {
  return audience !== 'public';
}

/** Archived content and the detail of failures: for editors only. */
export function seesEverything(audience: Audience): boolean {
  return audience === 'editor';
}
