'use client';

import { History, Plus, Table2 } from 'lucide-react';

import { TYPE_ICONS, type Saved } from './visualizations-panel';

/** `results`, `versions`, `new` (a new chart) or `chart:<id>`. */
export type Tab = string;

/** The tab list over the results: the rows, each chart, the versions, a new chart. */
export function ResultTabs({
  tab,
  tabShown,
  charts,
  creating,
  canAddChart,
  onTab,
  onNewChart,
}: {
  tab: Tab;
  /** Whether the selected tab is one that is drawn. */
  tabShown: boolean;
  charts: Saved[] | null;
  creating: boolean;
  canAddChart: boolean;
  onTab: (tab: Tab) => void;
  onNewChart: () => void;
}) {
  // Roving focus over the result tabs: arrows, Home and End move to a tab and
  // select it, as the pointer does.
  const moveBetweenTabs = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    const tabs = [
      ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
        '[role="tab"]',
      ),
    ];
    const from = tabs.indexOf(event.target as HTMLButtonElement);
    if (from < 0) return;
    event.preventDefault();
    const to =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? tabs.length - 1
          : (from + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) %
            tabs.length;
    tabs[to].focus();
    tabs[to].click();
  };

  return (
    // oxlint-disable-next-line jsx-a11y/interactive-supports-focus -- keys bubble up from the tabs, which are the focusable parts
    <div
      className="result-tabs"
      role="tablist"
      aria-label="Results"
      onKeyDown={moveBetweenTabs}
    >
      <button
        type="button"
        role="tab"
        id="query-tab-results"
        aria-selected={tab === 'results'}
        aria-controls="query-tabpanel"
        tabIndex={tab === 'results' || !tabShown ? 0 : -1}
        onClick={() => onTab('results')}
      >
        <Table2 size={14} aria-hidden="true" /> Query results
      </button>
      {charts?.map((chart) => {
        const Icon = TYPE_ICONS[chart.type];
        return (
          <button
            key={chart.id}
            type="button"
            role="tab"
            id={`query-tab-chart:${chart.id}`}
            aria-selected={tab === `chart:${chart.id}`}
            aria-controls="query-tabpanel"
            tabIndex={tab === `chart:${chart.id}` ? 0 : -1}
            title={chart.title}
            onClick={() => onTab(`chart:${chart.id}`)}
          >
            <Icon size={14} aria-hidden="true" />
            <span>{chart.title}</span>
          </button>
        );
      })}
      {!creating && (
        <button
          type="button"
          role="tab"
          id="query-tab-versions"
          aria-selected={tab === 'versions'}
          aria-controls="query-tabpanel"
          tabIndex={tab === 'versions' ? 0 : -1}
          onClick={() => onTab('versions')}
        >
          <History size={14} aria-hidden="true" /> Versions
        </button>
      )}
      <span className="results-spacer" />
      {canAddChart && (
        <button
          type="button"
          role="tab"
          className="new-chart"
          id="query-tab-new"
          aria-selected={tab === 'new'}
          aria-controls="query-tabpanel"
          tabIndex={tab === 'new' ? 0 : -1}
          onClick={onNewChart}
        >
          <Plus size={14} aria-hidden="true" /> New chart
        </button>
      )}
    </div>
  );
}
