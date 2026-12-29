'use client';

import { Search } from 'lucide-react';

/** The field that narrows the list under it, the same on every page. */
export function SearchBox({
  label,
  value,
  onChange,
}: {
  /** What it searches, as its placeholder and its name: "Search queries". */
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="list-search">
      <Search size={14} aria-hidden="true" />
      <input
        type="search"
        placeholder={label}
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}
