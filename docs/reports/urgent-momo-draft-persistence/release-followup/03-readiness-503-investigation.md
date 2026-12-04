# 03 — Readiness 503 investigation

`src/app/api/health/ready/route.ts` runs `SELECT 1` against the configured
database with a 5-second timeout. It returns 200 only when that query succeeds,
and 503 with `{"status":"not_ready"}` when it fails. It deliberately exposes no
connection detail to anonymous callers.

Render application logs for `srv-dbnaciff3r2c7382tjgg` show six
`readiness_probe_failed` entries between 2026-11-27 and 2026-12-03. The logged
reason is the error class only, with no credentials or connection string.

Live probes on 2026-12-04 showed an intermittent pattern:

- two probes timed out at the client;
- one returned HTTP 503;
- the next three returned HTTP 200.

The endpoint is truthful: it reports 503 while the database is unreachable and
200 once the connection is warm. This is a database availability/cold-start
characteristic of the hosted environment, not an unconditional or fake failure.
No change was made to the readiness endpoint, health check path, or Render
health check configuration.

The fix under release does not touch database configuration or connectivity.
After the new deployment becomes live, readiness must be re-probed and the
result recorded in `04-merge-and-deployment.md` and `08-final-release-report.md`.
