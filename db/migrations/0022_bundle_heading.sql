-- What each installed bundle calls itself, so that exporting it again writes
-- the same heading rather than that of the dashboard the export started from.
-- Bundles installed before these columns existed have none until imported again.

ALTER TABLE bundle_sources ADD COLUMN title text, ADD COLUMN description text;
