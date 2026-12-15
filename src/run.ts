import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { evaluateAlerts } from "./alerts.ts";
import { renderDigest } from "./digest.ts";
import { log } from "./log.ts";
import { normaliseReport, topCounts } from "./normalise.ts";
import { fetchLatestReports, type FetchFn } from "./openfda.ts";
import { loadState, partitionNew, saveState } from "./state.ts";
import { DEFAULT_THRESHOLDS, type RunSummary, type Thresholds, type VetReport } from "./types.ts";

export interface RunOptions {
  limit: number;
  statePath: string;
  outDir: string;
  dryRun: boolean;
  thresholds?: Thresholds;
  fetchFn?: FetchFn;
  webhookUrl?: string | null;
  now?: Date;
}

function share(reports: VetReport[], predicate: (report: VetReport) => boolean): number {
  if (reports.length === 0) return 0;
  return Number((reports.filter(predicate).length / reports.length).toFixed(4));
}

export async function runAutomation(options: RunOptions): Promise<RunSummary> {
  const started = options.now ?? new Date();
  const runId = randomUUID();
  const thresholds = options.thresholds ?? DEFAULT_THRESHOLDS;
  log("info", "run_started", { runId, limit: options.limit, dryRun: options.dryRun });

  const fetched = await fetchLatestReports(options.limit, { fetchFn: options.fetchFn });
  log("info", "source_fetched", {
    runId,
    url: fetched.url,
    retrievedAt: fetched.retrievedAt,
    attempts: fetched.attempts,
    records: fetched.results.length,
    sourceTotal: fetched.total,
  });

  const reports: VetReport[] = [];
  let invalidSkipped = 0;
  for (const raw of fetched.results) {
    const report = normaliseReport(raw);
    if (report) reports.push(report);
    else invalidSkipped += 1;
  }
  if (reports.length === 0) {
    throw new Error("source returned no usable reports; failing loudly instead of writing an empty digest");
  }

  const state = await loadState(options.statePath);
  const { newIds, duplicateCount } = partitionNew(
    reports.map((report) => report.id),
    new Set(state.seenIds),
  );
  const newIdSet = new Set(newIds);
  const newReports = reports.filter((report) => newIdSet.has(report.id));

  const latestReceivedDate = reports.map((report) => report.receivedDate).sort().at(-1) ?? null;
  const sourceLagDays = latestReceivedDate
    ? Math.floor((started.getTime() - Date.parse(`${latestReceivedDate}T00:00:00Z`)) / 86400000)
    : null;

  const alerts = evaluateAlerts(newReports, thresholds, sourceLagDays);
  const finished = new Date();

  const summary: RunSummary = {
    runId,
    startedAt: started.toISOString(),
    finishedAt: finished.toISOString(),
    durationMs: finished.getTime() - started.getTime(),
    sourceUrl: fetched.url,
    retrievedAt: fetched.retrievedAt,
    sourceLastUpdated: fetched.lastUpdated,
    sourceTotalReports: fetched.total,
    fetched: fetched.results.length,
    newReports: newReports.length,
    duplicatesSkipped: duplicateCount,
    invalidSkipped,
    latestReceivedDate,
    sourceLagDays,
    dryRun: options.dryRun,
    alerts,
    topSpecies: topCounts(newReports.map((report) => report.species ?? "Not recorded")),
    topReactions: topCounts(newReports.flatMap((report) => report.reactions)),
    topActiveIngredients: topCounts(newReports.flatMap((report) => report.activeIngredients)),
    topBrandNames: topCounts(newReports.flatMap((report) => report.brandNames)),
    outcomeCounts: topCounts(newReports.flatMap((report) => report.outcomes), 20),
    missingFieldShares: {
      species: share(reports, (report) => report.species === null),
      serious_flag: share(reports, (report) => report.serious === null),
      onset_date: share(reports, (report) => report.onsetDate === null),
      reactions: share(reports, (report) => report.reactions.length === 0),
      outcomes: share(reports, (report) => report.outcomes.length === 0),
      brand_name: share(reports, (report) => report.brandNames.length === 0),
      active_ingredients: share(reports, (report) => report.activeIngredients.length === 0),
    },
    issueCounts: topCounts(reports.flatMap((report) => report.issues), 20),
  };

  await mkdir(options.outDir, { recursive: true });
  const stamp = summary.finishedAt.replaceAll(":", "-").replace(/\..*$/, "");
  await writeFile(join(options.outDir, `digest-${stamp}.md`), renderDigest(summary), "utf8");
  await writeFile(join(options.outDir, `summary-${stamp}.json`), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  await writeFile(join(options.outDir, "latest-summary.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");

  if (!options.dryRun) {
    await saveState(options.statePath, {
      version: 1,
      seenIds: [...state.seenIds, ...newIds],
      lastRunAt: summary.finishedAt,
      totalRuns: state.totalRuns + 1,
    });
  }

  if (options.webhookUrl && alerts.length > 0 && !options.dryRun) {
    const response = await fetch(options.webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ runId, alerts, newReports: summary.newReports, sourceUrl: summary.sourceUrl }),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`alert webhook returned HTTP ${response.status}`);
    log("info", "alert_webhook_sent", { runId, alerts: alerts.length });
  }

  log("info", "run_finished", {
    runId,
    fetched: summary.fetched,
    newReports: summary.newReports,
    duplicatesSkipped: summary.duplicatesSkipped,
    invalidSkipped: summary.invalidSkipped,
    alerts: alerts.length,
    durationMs: summary.durationMs,
  });
  return summary;
}
