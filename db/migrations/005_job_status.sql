-- Worker health for the back-office: one row per job, updated on EVERY run (including idle ones).
-- `job_runs` (004) keeps the history of notable runs; this table answers "is each worker alive right now?".
CREATE TABLE job_status (
  job          text PRIMARY KEY,
  last_run_at  timestamptz NOT NULL,
  last_ok_at   timestamptz,
  last_error   text,
  last_detail  jsonb NOT NULL DEFAULT '{}'
);
