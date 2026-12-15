import type { Alert, Thresholds, VetReport } from "./types.ts";
import { topCounts } from "./normalise.ts";

const DEATH_OUTCOMES = new Set(["Died", "Euthanized"]);

export function evaluateAlerts(
  newReports: VetReport[],
  thresholds: Thresholds,
  sourceLagDays: number | null,
): Alert[] {
  const alerts: Alert[] = [];
  const total = newReports.length;

  if (sourceLagDays !== null && sourceLagDays > thresholds.sourceLagDays) {
    alerts.push({
      rule: "stale_source",
      severity: "warning",
      message: `Latest report in the source is ${sourceLagDays} days old, above the ${thresholds.sourceLagDays} day threshold. Treat the digest as a catch-up batch, not same-day news.`,
      value: sourceLagDays,
      threshold: thresholds.sourceLagDays,
    });
  }
  if (total === 0) return alerts;

  const deathCount = newReports.filter((report) =>
    report.outcomes.some((outcome) => DEATH_OUTCOMES.has(outcome)),
  ).length;
  if (deathCount >= thresholds.deathOutcomes) {
    alerts.push({
      rule: "death_outcomes",
      severity: "critical",
      message: `${deathCount} new report(s) record a Died or Euthanized outcome. Review before sharing the digest.`,
      value: deathCount,
      threshold: thresholds.deathOutcomes,
    });
  }

  const seriousKnown = newReports.filter((report) => report.serious !== null);
  const seriousShare = seriousKnown.length === 0
    ? 0
    : seriousKnown.filter((report) => report.serious === true).length / seriousKnown.length;
  if (seriousShare > thresholds.seriousShare) {
    alerts.push({
      rule: "serious_share",
      severity: "warning",
      message: `${(seriousShare * 100).toFixed(1)} percent of new reports with a known flag are marked serious, above the ${(thresholds.seriousShare * 100).toFixed(0)} percent threshold.`,
      value: Number(seriousShare.toFixed(4)),
      threshold: thresholds.seriousShare,
    });
  }

  for (const [reaction, count] of topCounts(newReports.flatMap((report) => report.reactions), 50)) {
    if (count >= thresholds.reactionSpike) {
      alerts.push({
        rule: "reaction_spike",
        severity: "warning",
        message: `Reaction "${reaction}" appears in ${count} new report(s), at or above the spike threshold of ${thresholds.reactionSpike}.`,
        value: count,
        threshold: thresholds.reactionSpike,
      });
    }
  }

  const missingSpeciesShare = newReports.filter((report) => report.species === null).length / total;
  if (missingSpeciesShare > thresholds.missingSpeciesShare) {
    alerts.push({
      rule: "missing_species_share",
      severity: "info",
      message: `${(missingSpeciesShare * 100).toFixed(1)} percent of new reports have no species recorded, above the ${(thresholds.missingSpeciesShare * 100).toFixed(0)} percent data-quality threshold.`,
      value: Number(missingSpeciesShare.toFixed(4)),
      threshold: thresholds.missingSpeciesShare,
    });
  }

  return alerts;
}
