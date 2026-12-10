-- Embed tokens: a link that shows one chart of one dashboard inside another site.
--
-- A token is a random secret. Only its SHA-256 is stored, so a leaked table
-- cannot be replayed as links, and revoking one is a column, so it takes effect
-- on the next request. It is tied to a dashboard and a chart, not to a widget:
-- saving a dashboard replaces its widgets, and their ids with them. A chart
-- that leaves the dashboard, or a dashboard that is deleted, ends its tokens.

CREATE TABLE embed_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash bytea NOT NULL UNIQUE,
  dashboard_id uuid NOT NULL REFERENCES dashboards (id) ON DELETE CASCADE,
  visualization_id uuid NOT NULL REFERENCES visualizations (id) ON DELETE CASCADE,
  label text NOT NULL DEFAULT '' CHECK (length(label) <= 120),
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  last_used_at timestamptz
);
CREATE INDEX embed_tokens_dashboard_idx ON embed_tokens (dashboard_id);
