'use client';

import { useRef } from 'react';

export type TabLink = { id: string; title: string; failed: number };

/** The id of the panel the tabs switch. */
export const TAB_PANEL = 'dashboard-tab-panel';
export const tabId = (id: string): string => `tab-${id}`;

/** A dashboard's tabs, under its filters: one stop for Tab, the arrows move. */
export function DashboardTabList({
  tabs,
  active,
  onSelect,
}: {
  tabs: TabLink[];
  active: string;
  onSelect: (id: string) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const move = (event: React.KeyboardEvent) => {
    const at = tabs.findIndex((tab) => tab.id === active);
    const to =
      event.key === 'ArrowRight'
        ? (at + 1) % tabs.length
        : event.key === 'ArrowLeft'
          ? (at - 1 + tabs.length) % tabs.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? tabs.length - 1
              : -1;
    if (to < 0) return;
    event.preventDefault();
    onSelect(tabs[to].id);
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };
  return (
    <div
      ref={list}
      className="dashboard-tabs"
      role="tablist"
      aria-label="Sections"
    >
      {tabs.map((tab) => (
        <button
          key={tab.id}
          id={tabId(tab.id)}
          type="button"
          role="tab"
          aria-selected={tab.id === active}
          aria-controls={TAB_PANEL}
          tabIndex={tab.id === active ? 0 : -1}
          onClick={() => onSelect(tab.id)}
          onKeyDown={move}
        >
          {tab.title}
          {tab.failed > 0 && (
            <i title={`${tab.failed} failed`}>
              <span className="sr-only">, {tab.failed} failed</span>
            </i>
          )}
        </button>
      ))}
    </div>
  );
}
