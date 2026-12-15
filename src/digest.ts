import type { RunSummary } from "./types.ts";

function table(rows: Array<[string, number]>, header: string): string {
  if (rows.length === 0) return "_None in this batch._";
  const lines = [`| ${header} | Count |`, "| --- | ---: |"];
  for (const [label, count] of rows) lines.push(`| ${label.replaceAll("|", "/")} | ${count} |`);
  return lines.join("\n");
}

export function renderDigest(summary: RunSummary): string {
  const alertLines = summary.alerts.length === 0
    ? "- No alert rules fired for this batch."
    : summary.alerts.map((alert) => `- [${alert.severity}] ${alert.rule}: ${alert.message}`).join("\n");
  const missingLines = Object.entries(summary.missingFieldShares)
    .map(([field, share]) => `- ${field}: ${(share * 100).toFixed(1)} percent of fetched reports`)
    .join("\n");

  return `# Veterinary safety daily digest

Generated ${summary.finishedAt} by run ${summary.runId}${summary.dryRun ? " (dry run, state not updated)" : ""}.

## Source

- Live source: ${summary.sourceUrl}
- Retrieved at: ${summary.retrievedAt}
- Source last updated: ${summary.sourceLastUpdated ?? "not stated by source"}
- Total reports held by source: ${summary.sourceTotalReports}
- Latest report received date in batch: ${summary.latestReceivedDate ?? "none"}
- Source lag: ${summary.sourceLagDays === null ? "unknown" : `${summary.sourceLagDays} days`}

Reports are unvalidated submissions to the United States Food and Drug
Administration Center for Veterinary Medicine, published through openFDA.
They show that a report was filed, not that a product caused an outcome.
Do not use this digest for medical or purchasing decisions.

## Batch

| Measure | Count |
| --- | ---: |
| Fetched | ${summary.fetched} |
| New since last run | ${summary.newReports} |
| Duplicates skipped (idempotency) | ${summary.duplicatesSkipped} |
| Invalid records skipped | ${summary.invalidSkipped} |

## Alerts

${alertLines}

## Top species (new reports)

${table(summary.topSpecies, "Species")}

## Top reactions (new reports)

${table(summary.topReactions, "Reaction")}

## Top active ingredients (new reports)

${table(summary.topActiveIngredients, "Active ingredient")}

## Top brand names as published (new reports)

${table(summary.topBrandNames, "Brand name")}

## Outcomes (new reports)

${table(summary.outcomeCounts, "Outcome")}

## Data quality in fetched batch

${missingLines}

Issue counts:

${table(summary.issueCounts, "Issue")}
`;
}
