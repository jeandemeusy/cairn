'use client';

import './globals.css';
import './(studio)/studio.css';

/**
 * The last resort, for a failure in the root layout itself. It replaces the
 * whole document, so it brings its own <html> and the stylesheets it needs.
 */
export default function GlobalError({ retry }: { retry: () => void }) {
  return (
    <html lang="en">
      <body>
        <title>Something went wrong · Cairn</title>
        <main className="fallback-page">
          <div className="studio-card fallback-card" role="alert">
            <h1 className="fallback-title">Something went wrong</h1>
            <p className="studio-muted">
              The page could not be shown. Try again; if it keeps happening,
              reload the page in a moment.
            </p>
            <button
              type="button"
              className="studio-button primary"
              onClick={() => retry()}
            >
              Try again
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
