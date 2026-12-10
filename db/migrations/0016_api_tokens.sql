-- Read-only API tokens: a secret an account makes for its own scripts and tools.
--
-- A token reads what its owner reads, and nothing else: it is looked up on
-- every request, so disabling the account, changing its role or revoking the
-- token takes effect at once. Only a SHA-256 of the secret is stored, so a
-- leaked table cannot be replayed as tokens.

CREATE TABLE api_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  label text NOT NULL DEFAULT '' CHECK (length(label) <= 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  last_used_at timestamptz
);
CREATE INDEX api_tokens_user_idx ON api_tokens (user_id);
