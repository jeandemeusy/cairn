import type { SqlPosition } from '@/lib/query/origin';
import type { ApiError } from '../api';

/** Where in the SQL a failed request says it went wrong, when it does. */
export const positionOf = (error: ApiError | null): SqlPosition | null =>
  (error?.details.position as SqlPosition | undefined) ?? null;

/**
 * What the server said about a failed request, with its hint and the place in
 * the SQL when it gave them.
 */
export function ErrorBox({
  error,
  position = positionOf(error),
  onGo,
}: {
  error: ApiError | null;
  /** The place to show, when it is not the one the server gave. */
  position?: SqlPosition | null;
  /** Moves the caret there. */
  onGo?: () => void;
}) {
  if (!error) return null;
  const { hint, detail, sqlstate } = error.details as {
    hint?: string;
    detail?: string;
    sqlstate?: string;
  };
  const where = position && `Line ${position.line}, column ${position.column}`;
  return (
    <div className="studio-error" role="alert">
      <strong>{error.message}</strong>
      {position && (
        <p>
          {onGo ? (
            <button type="button" className="error-place" onClick={onGo}>
              {where}
            </button>
          ) : (
            where
          )}
          {position.fragment && (
            <>
              , in{' '}
              <a href={`/queries/${position.fragment.slug}`}>
                {position.fragment.slug}
              </a>{' '}
              at its line {position.fragment.line}
            </>
          )}
        </p>
      )}
      {detail && <p>{detail}</p>}
      {hint && <p>Hint: {hint}</p>}
      {sqlstate && <small>SQLSTATE {sqlstate}</small>}
    </div>
  );
}
