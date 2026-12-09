-- What a bundle last installed, so an update can tell an item an editor changed
-- since from one still as the bundle left it.
--
-- `installed_hash` is a digest of the item's content as stored right after the
-- bundle wrote it (see lib/bundles/state.ts). An item whose content no longer
-- hashes to it was edited here. Items installed before this column existed
-- have none: they are compared with the incoming bundle directly.

ALTER TABLE queries ADD COLUMN installed_hash text;
ALTER TABLE visualizations ADD COLUMN installed_hash text;
ALTER TABLE dashboards ADD COLUMN installed_hash text;
