import type { Metadata } from 'next';
import Link from 'next/link';

import './(studio)/studio.css';

export const metadata: Metadata = {
  title: 'Page not found · Cairn',
  robots: { index: false, follow: false },
};

/** An address with nothing behind it, outside the studio's own chrome. */
export default function NotFound() {
  return (
    <main className="fallback-page">
      <div className="studio-card fallback-card">
        <h1 className="fallback-title">Page not found</h1>
        <p className="studio-muted">
          This address does not lead anywhere. The page may have been moved,
          deleted or made private.
        </p>
        <Link className="studio-button primary" href="/">
          Go home
        </Link>
      </div>
    </main>
  );
}
