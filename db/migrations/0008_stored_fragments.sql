-- Stored fragments: a fragment with a refresh interval is computed once on its
-- own schedule into a table of the `fragments` schema, and the queries that
-- name it read that table instead of inlining its SQL.
--
-- Nothing is stored for a fragment unless an editor schedules it, so existing
-- queries and fragments behave exactly as before.

-- A fragment used to be unschedulable: drop that table check, found by what it
-- says rather than by a name PostgreSQL generated.
DO $$
DECLARE
  found text;
BEGIN
  FOR found IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'queries'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%refresh_seconds IS NULL%'
      AND pg_get_constraintdef(oid) LIKE '%kind%'
  LOOP
    EXECUTE format('ALTER TABLE queries DROP CONSTRAINT %I', found);
  END LOOP;
END $$;

-- Stored fragments live apart from stored results: the role that runs
-- dependent queries (APP_FRAGMENTS_DATABASE_URL) is granted SELECT on these
-- tables one by one and can see nothing else in this database.
CREATE SCHEMA IF NOT EXISTS fragments;

-- Where an incremental refresh left off. `watermark` is the highest
-- block_number stored; `built_at` is when the table was last rebuilt in full,
-- which bounds how long an incremental table may go without being rebuilt.
ALTER TABLE query_results
  ADD COLUMN watermark bigint,
  ADD COLUMN built_at timestamptz;
