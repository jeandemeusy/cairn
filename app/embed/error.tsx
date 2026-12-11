'use client';

/** A tile that failed while rendering: one line, with no studio around it. */
export default function EmbedError({ retry }: { retry: () => void }) {
  return (
    <p className="embed-note" role="alert">
      This tile could not be shown.{' '}
      <button type="button" className="embed-retry" onClick={() => retry()}>
        Try again
      </button>
    </p>
  );
}
