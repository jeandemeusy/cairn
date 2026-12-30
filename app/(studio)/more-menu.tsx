'use client';

import { BookOpen, Ellipsis, LogOut } from 'lucide-react';
import Link from 'next/link';
import { useId, useRef } from 'react';

import { StyleSwitch, ThemeSwitch } from '../style';

const EDGE = 8;

/**
 * What is seldom needed, behind the dots at the sidebar's foot: the guide, the
 * appearance and signing out. For anyone, signed in or not. The switches stay
 * mounted while it is closed: one of them follows the system's light and dark.
 */
export function MoreMenu({
  onNavigate,
  onSignOut,
}: {
  onNavigate: () => void;
  /** Absent for whoever is not signed in. */
  onSignOut?: () => void;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="sidebar-icon"
        title="More"
        aria-label="More: guide, appearance and account"
        popoverTarget={id}
      >
        <Ellipsis size={16} aria-hidden="true" />
      </button>
      <div
        ref={pop}
        id={id}
        popover="auto"
        className="more-pop"
        onToggle={(event) => {
          const box = event.currentTarget;
          if (event.newState !== 'open' || !button.current) return;
          // Above its button and ending with it, so that it covers the sidebar
          // and not the page.
          const rect = button.current.getBoundingClientRect();
          box.style.left = `${Math.max(EDGE, rect.right - box.offsetWidth)}px`;
          box.style.bottom = `${window.innerHeight - rect.top + 6}px`;
        }}
      >
        <Link
          href="/guide"
          className="nav-link"
          onClick={() => {
            pop.current?.hidePopover();
            onNavigate();
          }}
        >
          <BookOpen size={16} aria-hidden="true" />
          <span>Guide</span>
        </Link>
        <div className="more-appearance">
          <div>
            <span aria-hidden="true">Style</span>
            <StyleSwitch />
          </div>
          <div>
            <span aria-hidden="true">Theme</span>
            <ThemeSwitch />
          </div>
        </div>
        {onSignOut && (
          <button type="button" className="nav-link" onClick={onSignOut}>
            <LogOut size={16} aria-hidden="true" />
            <span>Sign out</span>
          </button>
        )}
      </div>
    </>
  );
}
