-- How often each dashboard is opened, by day. A count and nothing about who:
-- no account, no address.

CREATE TABLE dashboard_opens (
  dashboard_id uuid NOT NULL REFERENCES dashboards (id) ON DELETE CASCADE,
  day date NOT NULL,
  opens integer NOT NULL DEFAULT 1,
  PRIMARY KEY (dashboard_id, day)
);
