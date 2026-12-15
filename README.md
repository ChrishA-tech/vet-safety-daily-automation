# Vet Safety Daily Automation

A TypeScript daily automation that turns live animal adverse event reports
into a reviewed digest. Each run fetches the most recent reports from the
openFDA animalandveterinary endpoint, skips reports already seen in a
persistent state file so reruns are idempotent, evaluates alert rules over
the new reports only, writes a markdown digest plus a JSON summary, and
emits structured JSON logs for observability. It is built to run unattended
once a day under cron, systemd, or the included scheduled GitHub Actions
workflow.

Reports are unvalidated submissions to the United States Food and Drug
Administration Center for Veterinary Medicine. A report shows that a filing
was made, not that a product caused an outcome. This project is an
automation and data-quality exercise, not a veterinary or purchasing tool.

## Live data only

- Source: `https://api.fda.gov/animalandveterinary/event.json` with
  `limit` and `sort=original_receive_date:desc` query parameters, fetched
  live at run time with no API key.
- Every run records the exact request URL and retrieval timestamp in its
  digest, JSON summary, and logs.
- There is no bundled, stored, or fallback dataset. Timeouts, HTTP errors,
  error payloads, and schema drift fail the run loudly and no digest is
  written. Retryable failures (HTTP 429, HTTP 5xx, network timeouts) are
  retried up to 3 attempts with exponential backoff first.
- Unit test fixtures are tiny, clearly labelled test-only placeholders for
  parsing, alert, state, and CLI logic. No number in this README comes
  from them.

## Architecture

| File | Responsibility |
| --- | --- |
| `src/cli.ts` | Argument parsing and validation, exit codes, help text |
| `src/run.ts` | Run orchestration: fetch, normalise, dedupe, alert, write outputs, update state |
| `src/openfda.ts` | Live fetch with timeout, retry with backoff, and payload schema checks |
| `src/normalise.ts` | Record parsing, compact-date validation, data-quality issue tagging |
| `src/state.ts` | Idempotency state: seen report ids, atomic write via temp file and rename, corrupt-state refusal |
| `src/alerts.ts` | Alert rules over new reports: death outcomes, serious share, reaction spikes, missing species, stale source |
| `src/digest.ts` | Markdown digest rendering |
| `src/log.ts` | Structured JSON logging, one event per line |
| `src/types.ts` | Shared types and default alert thresholds |

Zero runtime dependencies. Node 22 or newer runs the TypeScript directly.
Alert delivery is optional: if `ALERT_WEBHOOK_URL` is set in the
environment and rules fire on a non-dry run, the alert JSON is posted to
that webhook. The value is read at run time only and is never stored in
the repository.

## Run it

```bash
node src/cli.ts --help
node src/cli.ts --limit 500            # daily run, updates output/state.json
node src/cli.ts --limit 500            # rerun: 0 new, all duplicates skipped
node src/cli.ts --dry-run --limit 100  # fetch and report, state untouched
npm test                               # unit tests with coverage
```

Options: `--limit` (1 to 1000, default 500), `--state` (default
`output/state.json`), `--out` (default `output`), `--dry-run`, `--help`.
Invalid input exits with code 2 and prints usage. A failed run exits with
code 1 and logs a `run_failed` JSON event.

Scheduling, state handling, and alert routing are documented in
[docs/operations.md](docs/operations.md). The repository also carries a
CI workflow (tests plus CLI smoke checks on Node 22 and 24) and a daily
scheduled workflow that restores the state file from cache, runs the
automation, and uploads the digest as an artifact.

## Verified results, 15 December 2026

Live run retrieved 2026-12-15T15:34:54Z from
`https://api.fda.gov/animalandveterinary/event.json?limit=500&sort=original_receive_date%3Adesc`.
The source reported 1,378,854 total reports and a last-updated date of
2026-10-05.

| Check | Result |
| --- | --- |
| First run | 500 fetched, 500 new, 0 duplicates, 0 invalid, 11 alerts, 730 ms |
| Immediate rerun, same state | 500 fetched, 0 new, 500 duplicates skipped, 1 alert (stale source only) |
| Latest report received date in batch | 2026-06-26, a source lag of 172 days |
| Species in batch | Dog 406, not recorded 45, Cat 43, Cattle 4, Horse 2 |
| Outcomes in batch | Ongoing 238, Outcome Unknown 114, Recovered/Normal 79, Died 11, Euthanized 10, Recovered with Sequela 3 |
| Top reactions | Medication error NOS 61, Vomiting 53, Lack of efficacy (endoparasite) - heartworm 44 |
| Top active ingredients | Pyrantel Pamoate;Sarolaner 158, Moxidectin 81, Bedinvetmab 36 |
| Unit tests | 13 passed, 0 failed |
| Line coverage | 92.91 percent across `src/` |
| Invalid input | `--limit 0` and unknown flags exit with code 2 and usage text |

Alerts fired on the first run: stale source (172 days against a 30 day
threshold), death outcomes (21 reports with Died or Euthanized against a
threshold of 1), serious share (54.7 percent of reports with a known flag
against a 40 percent threshold), 7 reaction spikes at or above 25 reports,
and missing species share (9.0 percent against a 5 percent threshold).

## Error analysis, from the live batch

- **The source lags reality.** The newest report in the source was
  received 2026-06-26, 172 days before the run, even though the source
  metadata said last updated 2026-10-05. A naive daily digest would
  present months-old filings as today's news, so the stale-source rule
  fires and the digest states the lag in its header. The automation is
  honest about being a catch-up batch until the source catches up.
- **Missing fields cluster.** Species was missing in 45 of 500 reports
  (9.0 percent), the serious flag and onset date in 50 each (10.0
  percent), and outcomes in 45 (9.0 percent). The counts line up with
  manufacturing-defect filings that carry no animal record, so missing
  species is treated as a data-quality signal, not silently dropped.
- **Brand names are masked in this slice.** Every drug entry in the
  batch published the same brand value, MSK, across 850 drug entries, so
  brand-level trending is not possible from this field. Active
  ingredients are published with real values and are used for trending
  instead. The digest shows the brand table as published so the masking
  stays visible rather than hidden.
- **Counts exceed report totals where a report lists several entries.**
  Reaction, outcome, ingredient, and brand counts count entries, not
  reports, because one report can list multiple drugs and reactions.
  The digest labels these tables accordingly by section.
- **Idempotency held under rerun.** The second live run found 0 new
  reports and skipped all 500 as duplicates, and the only alert was the
  stale-source warning, which is evaluated on every run by design. Death
  and spike alerts evaluate new reports only, so a rerun never re-alerts
  the same filings.
- **Failure modes are loud.** Corrupt or schema-invalid state refuses to
  run rather than risking duplicate alerts, an empty or unusable source
  response aborts before writing a digest, and webhook failures surface
  as a failed run instead of a silent drop.

## Limitations

- No real users, customers, or traffic are claimed. The scheduling,
  idempotency, alerting, and observability are implemented and verified
  locally and in CI configuration; whether anyone reads the digest is
  out of scope.
- The fetch reads the most recent page only (up to 1000 reports). If
  more than that arrives between runs, older new reports are missed
  until pagination by received date is added.
- State is a single JSON file of seen ids. It grows without bound and
  suits a daily batch, not concurrent writers.
- Alert thresholds are defaults chosen for demonstration and live in
  `src/types.ts`; a production deployment would tune them with the
  people receiving the alerts.
- The webhook path is implemented and unit-testable through injected
  fetch, but no live webhook delivery has been exercised, because no
  real endpoint was available to send to.

## Licence

MIT. See [LICENSE](LICENSE).
