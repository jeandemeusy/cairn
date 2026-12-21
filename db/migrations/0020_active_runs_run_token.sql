-- A per-run token, set as the backend's application_name for the length of the
-- run. A cancel matches it in pg_stat_activity before pg_cancel_backend, so
-- neither a pid reused by a later connection nor the next run on the same
-- pooled connection is cancelled for a run that has already ended.
ALTER TABLE active_runs ADD COLUMN run_token text;
