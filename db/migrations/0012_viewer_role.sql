-- A role that reads and cannot edit.
--
-- A viewer signs in, and an administrator decides who is one. What a viewer may
-- see beyond the public is settled in the application, not here; this only lets
-- the account exist.

ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users
  ADD CONSTRAINT users_role_check CHECK (role IN ('viewer', 'editor', 'admin'));
