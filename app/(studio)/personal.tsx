'use client';

import { useEffect, useState } from 'react';
import { Star } from 'lucide-react';

import { newVisit } from './new-visit';

export type PersonalItem = { kind: 'dashboard' | 'query'; slug: string };
const key = (name: string) => `cairn.${name}`;
function readItems(name: string): PersonalItem[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key(name)) ?? '[]');
    return Array.isArray(value)
      ? value.filter(
          (item) =>
            item &&
            (item.kind === 'dashboard' || item.kind === 'query') &&
            typeof item.slug === 'string',
        )
      : [];
  } catch {
    return [];
  }
}
function writeItems(name: string, items: PersonalItem[]) {
  try {
    localStorage.setItem(key(name), JSON.stringify(items));
    window.dispatchEvent(new Event('cairn-personal'));
  } catch {
    /* Storage can be disabled. */
  }
}
const same = (a: PersonalItem, b: PersonalItem) =>
  a.kind === b.kind && a.slug === b.slug;
export function usePersonal(name: string) {
  const [items, setItems] = useState<PersonalItem[]>([]);
  useEffect(() => {
    const update = () => setItems(readItems(name));
    update();
    window.addEventListener('cairn-personal', update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener('cairn-personal', update);
      window.removeEventListener('storage', update);
    };
  }, [name]);
  return items;
}
export function Favorite({ item }: { item: PersonalItem }) {
  const favorites = usePersonal('favorites');
  const active = favorites.some((entry) => same(entry, item));
  return (
    <button
      type="button"
      className="studio-button favorite-button"
      aria-label={`${active ? 'Remove' : 'Add'} ${item.slug} ${active ? 'from' : 'to'} favorites`}
      title={active ? 'Remove from favorites' : 'Add to favorites'}
      aria-pressed={active}
      onClick={() =>
        writeItems(
          'favorites',
          active
            ? favorites.filter((entry) => !same(entry, item))
            : [...favorites, item],
        )
      }
    >
      <Star
        size={15}
        fill={active ? 'currentColor' : 'none'}
        aria-hidden="true"
      />
    </button>
  );
}
/** Counts a dashboard's opening, for editors to see which are read. */
export function CountOpen({ slug }: { slug: string }) {
  useEffect(() => {
    if (!newVisit(slug, localStorage)) return;
    // A count that is missed is no trouble to the reader.
    void fetch(`/api/v1/dashboards/${encodeURIComponent(slug)}/opens`, {
      method: 'POST',
      credentials: 'same-origin',
    }).catch(() => undefined);
  }, [slug]);
  return null;
}

export function Visit({ item }: { item: PersonalItem }) {
  const { kind, slug } = item;
  useEffect(() => {
    const item = { kind, slug };
    writeItems(
      'recent',
      [
        item,
        ...readItems('recent').filter((entry) => !same(entry, item)),
      ].slice(0, 20),
    );
  }, [kind, slug]);
  return null;
}
