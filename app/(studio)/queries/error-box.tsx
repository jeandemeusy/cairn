import type { ApiError } from '../api';

/** What the server said about a failed request, with its hint when it gave one. */
export function ErrorBox({ error }: { error: ApiError | null }) {
  if (!error) return null;
  const { hint, detail, sqlstate } = error.details as {
    hint?: string;
    detail?: string;
    sqlstate?: string;
  };
  return (
    <div className="studio-error" role="alert">
      <strong>{error.message}</strong>
      {detail && <p>{detail}</p>}
      {hint && <p>Hint: {hint}</p>}
      {sqlstate && <small>SQLSTATE {sqlstate}</small>}
    </div>
  );
}
