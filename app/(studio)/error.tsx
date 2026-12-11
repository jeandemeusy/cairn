'use client';

import Link from 'next/link';

/** A page that failed while rendering; the sidebar and the rest stay usable. */
export default function StudioError({ retry }: { retry: () => void }) {
  return (
    <div className="studio-page studio-narrow">
      <div className="studio-card" role="alert">
        <h1 className="fallback-title">Something went wrong</h1>
        <p className="studio-muted fallback-text">
          This page could not be shown. Try again, or go back home.
        </p>
        <div className="fallback-actions">
          <button
            type="button"
            className="studio-button primary"
            onClick={() => retry()}
          >
            Try again
          </button>
          <Link className="studio-button" href="/">
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}
