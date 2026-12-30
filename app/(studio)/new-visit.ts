/** Opened again within this long, a dashboard is still the same visit. */
const SAME_VISIT_MS = 30 * 60_000;

/** Whether an opening now is a new visit, for this browser; it is then noted. */
export function newVisit(
  slug: string,
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  now = Date.now(),
): boolean {
  try {
    const at = Number(storage.getItem(`cairn.opened.${slug}`));
    if (now - at < SAME_VISIT_MS) return false;
    storage.setItem(`cairn.opened.${slug}`, String(now));
  } catch {
    /* Without storage every opening counts. */
  }
  return true;
}
