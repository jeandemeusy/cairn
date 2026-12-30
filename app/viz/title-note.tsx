'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Info } from 'lucide-react';

/** How long the pointer may be away, on its way from the title to the note. */
const LEAVE_MS = 140;
/** The pointer crossing a title on its way elsewhere opens nothing. */
const ENTER_MS = 180;
const WIDTH = 320;
/** Between the title and the note, and from the note to the window's edge. */
const GAP = 6;
const EDGE = 8;

/** Under the title, or above it where there is more room; never past the window. */
function place(title: HTMLElement | null, box: HTMLElement) {
  if (!title) return;
  const rect = title.getBoundingClientRect();
  const width = Math.min(WIDTH, window.innerWidth - 2 * EDGE);
  box.style.width = `${width}px`;
  box.style.maxHeight = '';
  const below = window.innerHeight - rect.bottom - GAP - EDGE;
  const above = rect.top - GAP - EDGE;
  const up = box.offsetHeight > below && above > below;
  box.style.maxHeight = `${Math.max(80, up ? above : below)}px`;
  box.style.left = `${Math.max(EDGE, Math.min(rect.left, window.innerWidth - width - EDGE))}px`;
  box.style.top = `${up ? rect.top - GAP - box.offsetHeight : rect.bottom + GAP}px`;
}

/**
 * A tile's title with its note behind it: shown while the pointer is on either,
 * when the button has the keyboard's focus, and on a tap. The note is a popover,
 * in the browser's top layer, so no tile clips it.
 */
export function TitleNote({
  title,
  note,
  children,
}: {
  title: string;
  note: string;
  /** The title as the tile draws it. */
  children: ReactNode;
}) {
  const id = useId();
  const root = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  /** The press that takes the button's focus landed in the note itself. */
  const pressed = useRef(false);

  const show = () => {
    clearTimeout(timer.current);
    const box = pop.current;
    if (!box || box.matches(':popover-open')) return;
    box.showPopover();
    place(root.current, box);
  };
  const hide = () => {
    clearTimeout(timer.current);
    if (pop.current?.matches(':popover-open')) pop.current.hidePopover();
  };
  const later = (action: () => void, wait: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(action, wait);
  };

  useEffect(() => {
    const onScroll = (event: Event) => {
      const box = pop.current;
      if (!box?.matches(':popover-open') || box === event.target) return;
      // Focus from the keyboard scrolls its button into view: the note goes
      // along. Otherwise it closes, as the title moves from under the pointer.
      if (root.current?.querySelector('button:focus-visible'))
        place(root.current, box);
      else box.hidePopover();
    };
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      clearTimeout(timer.current);
    };
  }, []);

  return (
    <span
      ref={root}
      className="title-note"
      // A finger has no hover: it taps the button.
      onPointerEnter={(event) =>
        event.pointerType !== 'touch' && later(show, ENTER_MS)
      }
      onPointerLeave={(event) =>
        event.pointerType !== 'touch' && later(hide, LEAVE_MS)
      }
    >
      {children}
      <button
        type="button"
        className="title-note-button"
        aria-label={`About ${title}`}
        aria-describedby={id}
        onFocus={(event) =>
          event.currentTarget.matches(':focus-visible') && show()
        }
        onBlur={() => {
          if (!pressed.current) hide();
          pressed.current = false;
        }}
        onClick={show}
        onKeyDown={(event) => {
          if (
            event.key !== 'Escape' ||
            !pop.current?.matches(':popover-open')
          )
            return;
          event.stopPropagation();
          hide();
        }}
      >
        <Info size={13} aria-hidden="true" />
      </button>
      {/* `auto` also closes it on Escape and on a press elsewhere. */}
      <span
        ref={pop}
        id={id}
        popover="auto"
        className="title-note-pop"
        // Selecting its text or dragging its scrollbar keeps it open.
        onPointerDown={() => {
          pressed.current = document.activeElement?.closest('.title-note') === root.current;
        }}
      >
        {note}
      </span>
    </span>
  );
}
