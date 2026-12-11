'use client';

import {
  ChevronDown,
  Database,
  Play,
  Route,
  Square,
  Timer,
} from 'lucide-react';

/** Run, with Cancel in its place while one is going, and the menu of other ways to run. */
export function RunButton({
  running,
  cancelling,
  onCancel,
  hasSelection,
  onRun,
  menuOpen,
  onMenuOpen,
  canStore,
  storing,
  sqlDirty,
  onStore,
}: {
  running: boolean;
  cancelling: boolean;
  onCancel: () => void;
  hasSelection: boolean;
  onRun: (explain?: 'plan' | 'analyze') => void;
  menuOpen: boolean;
  onMenuOpen: (open: boolean) => void;
  /** The query is a stored one that may be changed. */
  canStore: boolean;
  storing: boolean;
  sqlDirty: boolean;
  onStore: () => void;
}) {
  return (
    <div className="split-button menu-anchor">
      {running ? (
        <button
          type="button"
          className="studio-button primary cancel-run"
          onClick={() => onCancel()}
          disabled={cancelling}
          title="Stop this run"
        >
          <Square size={12} aria-hidden="true" fill="currentColor" />
          {cancelling ? 'Cancelling…' : 'Cancel'}
        </button>
      ) : (
        <button
          type="button"
          className="studio-button primary"
          onClick={() => onRun()}
          title={
            hasSelection
              ? 'Run only the selected SQL, storing nothing (Cmd/Ctrl+Enter)'
              : 'Run and preview, storing nothing (Cmd/Ctrl+Enter)'
          }
        >
          <Play size={14} aria-hidden="true" />
          {hasSelection ? 'Run selection' : 'Run'}
        </button>
      )}
      {!running && (
        <button
          type="button"
          className="studio-button primary caret"
          aria-label="More ways to run"
          aria-expanded={menuOpen}
          onClick={() => onMenuOpen(!menuOpen)}
        >
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      )}
      {menuOpen && (
        <div className="menu right">
          <button
            type="button"
            onClick={() => {
              onMenuOpen(false);
              onRun();
            }}
          >
            <Play size={13} aria-hidden="true" />
            <span>
              {hasSelection ? 'Run selection' : 'Run'}
              <small>Preview up to 10,000 rows; nothing stored</small>
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              onMenuOpen(false);
              onRun('plan');
            }}
          >
            <Route size={13} aria-hidden="true" />
            <span>
              Explain
              <small>How the database would run it, without running it</small>
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              onMenuOpen(false);
              onRun('analyze');
            }}
          >
            <Timer size={13} aria-hidden="true" />
            <span>
              Explain and measure
              <small>
                Runs it, and says where the time went (EXPLAIN ANALYZE)
              </small>
            </span>
          </button>
          {canStore && (
            <button
              type="button"
              disabled={storing || sqlDirty}
              onClick={() => {
                onMenuOpen(false);
                onStore();
              }}
            >
              <Database size={13} aria-hidden="true" />
              <span>
                Run and store
                <small>
                  {sqlDirty
                    ? 'Save first: stored results come from saved versions'
                    : 'Replace the stored result its charts are drawn from'}
                </small>
              </span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
