-- A dashboard read in tabs instead of as one page: each of its headings starts
-- a tab, and this names the one that holds the tiles above the first heading.
-- A dashboard without it stays one page.

ALTER TABLE dashboards ADD COLUMN first_tab text CHECK (first_tab <> '');
