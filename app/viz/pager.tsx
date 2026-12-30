'use client';

import { createContext, useContext } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/**
 * Where a tile's footer keeps room for its table's pager, so the pages share a
 * line with the row count and the filter. Null where there is no such footer (an
 * enlarged tile, the chart editor): the pager then sits under the table.
 */
export const PagerSlot = createContext<HTMLElement | null>(null);

export function Pager({
  page,
  pages,
  onPage,
}: {
  /** From 0. */
  page: number;
  pages: number;
  onPage: (page: number) => void;
}) {
  const slot = useContext(PagerSlot);
  if (pages < 2) return null;
  const pager = (
    <div className="viz-table-pager">
      <button
        type="button"
        aria-label="Previous page"
        // Not `disabled`, which would drop the keyboard's focus at each end.
        aria-disabled={page === 0}
        onClick={() => page > 0 && onPage(page - 1)}
      >
        <ChevronLeft size={14} aria-hidden="true" />
      </button>
      <span>
        {page + 1} / {pages}
      </span>
      <button
        type="button"
        aria-label="Next page"
        aria-disabled={page >= pages - 1}
        onClick={() => page < pages - 1 && onPage(page + 1)}
      >
        <ChevronRight size={14} aria-hidden="true" />
      </button>
    </div>
  );
  return slot ? createPortal(pager, slot) : pager;
}
