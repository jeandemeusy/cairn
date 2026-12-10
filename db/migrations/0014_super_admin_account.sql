-- The account the environment manages, the one that signs in with a password and
-- no email, was called `editor`, which is also a role. It is now `super-admin`.
--
-- The row is renamed in place, so its sessions and everything it authored (which
-- point at its id) are untouched. The audit log keeps a text copy of the actor's
-- name; entries of this account are rewritten to the new name so one account does
-- not appear under two. Nothing happens on a database that has no such account.

DO $$
DECLARE
  env_id uuid;
  moved_id uuid;
  spare text;
  n integer := 2;
BEGIN
  SELECT id INTO env_id FROM users WHERE username = 'editor' AND managed_by_env;

  -- An invited account whose email began with `super-admin@` may hold the name:
  -- it moves aside to the first free `super-admin-N`, and so do its audit entries.
  -- This happens even when there is no `editor` row, so the environment-managed
  -- account can always be created under its name.
  SELECT id INTO moved_id FROM users WHERE username = 'super-admin' AND NOT managed_by_env;
  IF moved_id IS NOT NULL THEN
    LOOP
      spare := 'super-admin-' || n;
      EXIT WHEN NOT EXISTS (SELECT 1 FROM users WHERE username = spare);
      n := n + 1;
    END LOOP;
    UPDATE users SET username = spare, updated_at = now() WHERE id = moved_id;
    UPDATE audit_log SET actor = spare WHERE actor_id = moved_id;
  END IF;

  IF env_id IS NULL THEN
    RETURN;
  END IF;

  UPDATE users
     SET username = 'super-admin', display_name = 'Super admin', updated_at = now()
   WHERE id = env_id;
  UPDATE audit_log SET actor = 'super-admin' WHERE actor_id = env_id;
END
$$;
