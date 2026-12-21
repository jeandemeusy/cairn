-- When the backend serving a run started, as the data source reports it. A
-- cancel matches it before pg_cancel_backend, so a pid reused by a later
-- connection is never cancelled for a run that has already ended.
ALTER TABLE active_runs ADD COLUMN backend_start text;
