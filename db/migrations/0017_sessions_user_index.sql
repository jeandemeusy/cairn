-- Sessions are deleted by account when it is disabled, gets a new password or
-- has its hash rotated, and the foreign key checks them when an account is
-- removed: without an index each of those scans the whole table.

CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id);
