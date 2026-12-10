/**
 * Two letters for an avatar: the first letters of the first two words of the
 * name (`super-admin` is SA, `jean.demeusy@example.org` is JD), or the first two
 * characters of a single word. An address is read up to its `@`.
 */
export function initialsOf(name: string): string {
  const words = name
    .split('@')[0]
    .split(/[^a-z0-9]+/i)
    .filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return (words[0] ?? '').slice(0, 2).toUpperCase();
}
