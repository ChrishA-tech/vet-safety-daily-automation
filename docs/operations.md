# Operations

How to run this automation every day, what state it keeps, and how alerts
reach a human.

## Scheduling options

GitHub Actions (included): `.github/workflows/daily-digest.yml` runs at
07:15 UTC daily and on manual dispatch. It restores `output/state.json`
from the Actions cache, runs `node src/cli.ts --limit 500`, and uploads
the digest and summary as a build artifact. Cache eviction can lose the
state file; the next run then treats the fetched page as new and
re-alerts, which is visible in the digest as a full-size new batch rather
than a silent error.

Cron on a server:

```cron
15 7 * * * cd /srv/vet-safety-daily-automation && /usr/bin/node src/cli.ts --limit 500 >> output/run.log 2>&1
```

systemd timer: a oneshot service running the same command with a daily
timer gives journal logging and failure notification through
`OnFailure=` units.

## State and idempotency

`output/state.json` holds every report id already processed, the last run
timestamp, and a run counter. Writes are atomic (temp file, then rename),
so a crash mid-write cannot corrupt the previous state. A corrupt or
schema-invalid state file stops the run with an error instead of
resetting silently, because a silent reset would re-alert old filings.
Delete the state file only when a deliberate full reprocess is wanted.

`--dry-run` fetches live data and writes a digest marked as a dry run,
but does not update state and does not send webhook alerts. Use it to
check thresholds or source health without side effects.

## Alerting

Rules evaluate new reports only, except the stale-source rule, which
evaluates every run:

| Rule | Default threshold | Severity |
| --- | --- | --- |
| Death outcomes (Died or Euthanized) | 1 report | critical |
| Serious share of reports with a known flag | above 40 percent | warning |
| Single reaction count | 25 reports | warning |
| Missing species share | above 5 percent | info |
| Source lag (newest report age) | above 30 days | warning |

Thresholds live in `src/types.ts`. To deliver alerts, set
`ALERT_WEBHOOK_URL` in the environment (or as a repository secret for the
scheduled workflow). When rules fire on a real run, the automation posts
JSON with the run id, the alerts, the new-report count, and the source
URL. A non-2xx webhook response fails the run so the scheduler surfaces
it. No webhook value is stored in the repository.

## Observability

Every run emits structured JSON log lines: `run_started`,
`source_fetched` (URL, retrieval timestamp, attempts, record count,
source total), `run_finished` (fetched, new, duplicates, invalid, alert
count, duration), `alert_webhook_sent`, and `run_failed` with the error
message. Each run also writes `digest-<timestamp>.md`,
`summary-<timestamp>.json`, and `latest-summary.json` in the output
directory, so a scheduler or dashboard can read the latest summary
without parsing logs.

Exit codes: 0 success, 1 run failure (source, state, or webhook), 2
invalid command-line input.

## Failure handling summary

- Retryable source failures (HTTP 429, HTTP 5xx, timeouts) retry up to
  3 attempts with exponential backoff, then fail the run.
- Error payloads and schema drift fail immediately with the reason
  logged. There is no fallback dataset.
- Invalid individual records (missing id or unparseable received date)
  are counted and skipped; a batch with zero usable records fails.
- State is updated only after the digest and summary are written, so a
  failed write does not mark reports as seen.
