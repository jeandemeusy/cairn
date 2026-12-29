-- The content each installed bundle was imported from, to tell whether the
-- file at its source has changed since.
--
-- `digest` is the one the import quoted (see bundleDigest in
-- lib/bundles/install.ts). Bundles installed before this column existed have
-- none: their file is compared with what is here instead.

ALTER TABLE bundle_sources ADD COLUMN digest text;
