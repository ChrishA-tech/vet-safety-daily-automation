export interface VetReport {
  id: string;
  receivedDate: string;
  onsetDate: string | null;
  species: string | null;
  breed: string | null;
  serious: boolean | null;
  typeOfInformation: string | null;
  reactions: string[];
  outcomes: string[];
  activeIngredients: string[];
  brandNames: string[];
  drugCount: number;
  issues: string[];
}

export interface Alert {
  rule: string;
  severity: "info" | "warning" | "critical";
  message: string;
  value: number;
  threshold: number;
}

export interface RunSummary {
  runId: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  sourceUrl: string;
  retrievedAt: string;
  sourceLastUpdated: string | null;
  sourceTotalReports: number;
  fetched: number;
  newReports: number;
  duplicatesSkipped: number;
  invalidSkipped: number;
  latestReceivedDate: string | null;
  sourceLagDays: number | null;
  dryRun: boolean;
  alerts: Alert[];
  topSpecies: Array<[string, number]>;
  topReactions: Array<[string, number]>;
  topActiveIngredients: Array<[string, number]>;
  topBrandNames: Array<[string, number]>;
  outcomeCounts: Array<[string, number]>;
  missingFieldShares: Record<string, number>;
  issueCounts: Array<[string, number]>;
}

export interface Thresholds {
  deathOutcomes: number;
  seriousShare: number;
  reactionSpike: number;
  missingSpeciesShare: number;
  sourceLagDays: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  deathOutcomes: 1,
  seriousShare: 0.4,
  reactionSpike: 25,
  missingSpeciesShare: 0.05,
  sourceLagDays: 30,
};
