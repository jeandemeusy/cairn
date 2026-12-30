-- How often everything a dashboard shows is refreshed, on top of the schedule
-- each query has of its own. NULL: only the queries' own schedules.

ALTER TABLE dashboards
  ADD COLUMN refresh_seconds integer
  CHECK (refresh_seconds IS NULL OR refresh_seconds >= 60);
