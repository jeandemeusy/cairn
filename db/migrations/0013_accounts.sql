-- Accounts an administrator manages: an email to sign in with, single-use links
-- to set a password, and a record of who changed what.
--
-- An invited account has an email and no password until its owner follows the
-- link. Only a SHA-256 of a link's token is stored, so a leaked table cannot be
-- replayed as links.

ALTER TABLE users ADD COLUMN email text CHECK (email = lower(email) AND length(email) <= 254);
CREATE UNIQUE INDEX users_email_key ON users (email);

CREATE TABLE user_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('invite', 'reset')),
  token_hash bytea NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX user_links_user_idx ON user_links (user_id);

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid REFERENCES users (id) ON DELETE SET NULL,
  -- Kept as text too: the entry outlives the account.
  actor text NOT NULL,
  action text NOT NULL,
  target text,
  detail jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX audit_log_at_idx ON audit_log (at DESC);
