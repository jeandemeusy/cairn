'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Info } from 'lucide-react';

/** How long the pointer may be away, on its way from the title to the note. */
const LEAVE_MS = 140;
/** The pointer crossing a title on its way elsewhere opens nothing. */
const ENTER_MS = 180;
const WIDTH = 320;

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

  const isOpen = () => pop.current?.matches(':popover-open') ?? false;
  const show = () => {
    clearTimeout(timer.current);
    const box = pop.current;
    const rect = root.current?.getBoundingClientRect();
    if (!box || !rect || isOpen()) return;
    const width = Math.min(WIDTH, window.innerWidth - 16);
    box.style.width = `${width}px`;
    box.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`;
    box.style.top = `${rect.bottom + 6}px`;
    box.showPopover();
    // Above the title when there is no room for it below.
    const height = box.offsetHeight;
    if (rect.bottom + 6 + height > window.innerHeight - 8 && rect.top > height)
      box.style.top = `${rect.top - 6 - height}px`;
  };
  const hide = () => {
    clearTimeout(timer.current);
    if (isOpen()) pop.current?.hidePopover();
  };
  const later = (action: () => void, wait: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(action, wait);
  };

  useEffect(() => {
    // It is placed once, so it goes when what it is beside moves.
    const onScroll = (event: Event) => {
      const box = pop.current;
      if (box !== event.target && box?.matches(':popover-open'))
        box.hidePopover();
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
        onBlur={hide}
        onClick={show}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || !isOpen()) return;
          event.stopPropagation();
          hide();
        }}
      >
        <Info size={13} aria-hidden="true" />
      </button>
      {/* `auto` also closes it on Escape and on a press elsewhere. */}
      <span ref={pop} id={id} popover="auto" className="title-note-pop">
        {note}
      </span>
    </span>
  );
}
