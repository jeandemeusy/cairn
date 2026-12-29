'use client';

import { Archive, GitFork, MoreHorizontal } from 'lucide-react';

/** The header's More menu: fork the query, or archive it. */
export function MoreMenu({
  open,
  onToggle,
  forkSlug,
  onForkSlug,
  onFork,
  confirmArchive,
  onConfirmArchive,
  onArchive,
}: {
  open: boolean;
  onToggle: () => void;
  forkSlug: string;
  onForkSlug: (slug: string) => void;
  onFork: () => void;
  confirmArchive: boolean;
  onConfirmArchive: (confirm: boolean) => void;
  /** Absent for what cannot be archived. */
  onArchive?: () => void;
}) {
  return (
    <div className="menu-anchor">
      <button
        type="button"
        className="studio-icon-button"
        aria-label="More"
        aria-expanded={open}
        onClick={() => onToggle()}
      >
        <MoreHorizontal size={15} aria-hidden="true" />
      </button>
      {open && (
        <div className="menu">
          <span className="inline-field">
            <GitFork size={14} aria-hidden="true" />
            <input
              className="studio-input"
              value={forkSlug}
              placeholder="new-slug"
              aria-label="Slug for the fork"
              onChange={(event) => onForkSlug(event.target.value)}
            />
            <button
              type="button"
              className="studio-button"
              disabled={!forkSlug}
              onClick={() => onFork()}
            >
              Fork
            </button>
          </span>
          {!onArchive ? null : confirmArchive ? (
            <span className="inline-field">
              <span>Archive this query? Its history is kept.</span>
              <button
                type="button"
                className="studio-button danger"
                onClick={() => onArchive()}
              >
                Archive
              </button>
              <button
                type="button"
                className="studio-button"
                onClick={() => onConfirmArchive(false)}
              >
                Cancel
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="studio-button"
              onClick={() => onConfirmArchive(true)}
            >
              <Archive size={13} aria-hidden="true" /> Archive
            </button>
          )}
        </div>
      )}
    </div>
  );
}
