'use client';

import { Palette } from 'lucide-react';
import { useId, useRef } from 'react';

import { StyleSwitch, ThemeSwitch } from '../style';

/**
 * The style and light or dark, chosen once and then out of the way. For anyone,
 * signed in or not. The switches stay mounted while closed: one of them follows
 * the system's light and dark.
 */
export function Appearance() {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="nav-link"
        title="Appearance"
        popoverTarget={id}
      >
        <Palette size={16} aria-hidden="true" />
        <span>Appearance</span>
      </button>
      <div
        id={id}
        popover="auto"
        className="appearance-pop"
        onBeforeToggle={(event) => {
          if (event.newState !== 'open' || !button.current) return;
          // Above its button, which is near the window's foot.
          const rect = button.current.getBoundingClientRect();
          event.currentTarget.style.left = `${rect.left}px`;
          event.currentTarget.style.bottom = `${window.innerHeight - rect.top + 6}px`;
        }}
      >
        <StyleSwitch />
        <ThemeSwitch />
      </div>
    </>
  );
}
