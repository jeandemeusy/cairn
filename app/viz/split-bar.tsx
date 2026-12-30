'use client';

import {
  type CSSProperties,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from 'react';

/** From the bar to its values, and from those to the window's edge. */
const GAP = 4;
const EDGE = 8;

export type SplitPart = {
  name: string;
  /** As the table writes it. */
  value: string;
  /** Of the bar's length; 0 draws no segment. */
  share: number;
  color: string;
};

/**
 * A cell's bar in segments. Its parts' values are its name for a screen reader,
 * and show on hover, on keyboard focus and on a tap, in a popover that no cell
 * or table clips.
 */
export function SplitBar({
  column,
  fraction,
  parts,
}: {
  column: string;
  /** How much of the longest bar this one is, from 0 to 1. */
  fraction: number;
  parts: SplitPart[];
}) {
  const bar = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLSpanElement>(null);

  const show = () => {
    const box = pop.current;
    if (!box || !bar.current) return;
    if (!box.matches(':popover-open')) box.showPopover();
    const rect = bar.current.getBoundingClientRect();
    const up = rect.bottom + GAP + box.offsetHeight > window.innerHeight - EDGE;
    box.style.left = `${Math.max(EDGE, Math.min(rect.left, window.innerWidth - box.offsetWidth - EDGE))}px`;
    box.style.top = `${up ? rect.top - GAP - box.offsetHeight : rect.bottom + GAP}px`;
  };
  const hide = () => {
    if (pop.current?.matches(':popover-open')) pop.current.hidePopover();
  };

  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  /** The pointer has a moment to go from the bar to its values. */
  const leave = (event: PointerEvent) => {
    if (event.pointerType !== 'touch') timer.current = setTimeout(hide, 120);
  };
  const stay = () => clearTimeout(timer.current);

  // Only while its values show: a table has a bar in every row.
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onScroll = () => {
      // Keyboard focus scrolls its bar into view: the values go along.
      if (bar.current?.matches(':focus-visible')) show();
      else hide();
    };
    window.addEventListener('scroll', onScroll, true);
    return () => window.removeEventListener('scroll', onScroll, true);
  }, [open]);

  return (
    <>
      <button
        ref={bar}
        type="button"
        className="viz-split"
        aria-label={`${column} split: ${parts.map((part) => `${part.name} ${part.value}`).join(', ')}`}
        // Keeps a clipped cell's own title from showing over the values.
        title=""
        onPointerEnter={(event) => {
          stay();
          if (event.pointerType !== 'touch') show();
        }}
        onPointerLeave={leave}
        onFocus={(event) =>
          event.currentTarget.matches(':focus-visible') && show()
        }
        onBlur={hide}
        onClick={(event) => {
          // Not a click on the row.
          event.stopPropagation();
          show();
        }}
      >
        {fraction > 0 && (
          <span style={{ '--bar': fraction } as CSSProperties}>
            {parts.map(
              (part, at) =>
                part.share > 0 && (
                  <i
                    key={at}
                    style={{ flexGrow: part.share, background: part.color }}
                  />
                ),
            )}
          </span>
        )}
      </button>
      {/* `auto` also closes it on Escape and on a press elsewhere. */}
      <span
        ref={pop}
        popover="auto"
        className="viz-split-pop"
        aria-hidden="true"
        onToggle={(event) => setOpen(event.newState === 'open')}
        onPointerEnter={stay}
        onPointerLeave={leave}
        onClick={(event) => event.stopPropagation()}
      >
        {parts.map((part, at) => (
          <span key={at}>
            <i style={{ background: part.color }} />
            {part.name}
            <b>{part.value}</b>
          </span>
        ))}
      </span>
    </>
  );
}
