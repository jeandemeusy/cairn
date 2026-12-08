-- Images for dashboard image tiles. The bytes live here, not on disk, so a
-- dashboard, its images and its bundle export move together with the database.
--
-- Raster formats only: an SVG can carry script, and the page's policy allows
-- images from the app's own origin. The size cap keeps a single upload small
-- enough to hold in memory and to carry in a bundle.
CREATE TABLE images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_type text NOT NULL
    CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
  data bytea NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 2097152),
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- An image tile is a widget of kind 'image': its `text` holds the image's id,
-- and its options carry `alt` and `fit`.
ALTER TABLE dashboard_widgets DROP CONSTRAINT dashboard_widgets_kind_check;
ALTER TABLE dashboard_widgets
  ADD CONSTRAINT dashboard_widgets_kind_check
  CHECK (kind IN ('visualization', 'text', 'image'));
