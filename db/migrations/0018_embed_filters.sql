-- Embed links can carry dashboard filters.
--
-- A link shows one chart at the dashboard's defaults, so a chart that needs a
-- filter with no default (a client, a relay) could never be shown. The filters
-- are fixed when the link is made and kept with it, never read from the
-- address: a link still shows exactly one view of one chart, and cannot be
-- turned into a way to read the chart for other values.

ALTER TABLE embed_tokens
  ADD COLUMN filters jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(filters) = 'object');
