-- Where each installed bundle came from.
--
-- A bundle is identified by its name, which any file can claim. Recording the
-- source (the URL it was downloaded from, or `inline` when it was sent as is)
-- lets the preview flag a same-named bundle arriving from somewhere else, which
-- would otherwise update the first one's items as a plain update.

CREATE TABLE bundle_sources (
  name text PRIMARY KEY,
  source text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
