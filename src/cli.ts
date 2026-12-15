import { log } from "./log.ts";
import { runAutomation } from "./run.ts";

const USAGE = `Usage: node src/cli.ts [options]

Fetches the most recent animal adverse event reports from the live openFDA
animalandveterinary endpoint, skips reports already seen in the state file
(idempotent daily runs), evaluates alert rules, and writes a markdown digest
plus a JSON summary.

Options:
  --limit <1-1000>   Reports to fetch per run (default 500)
  --state <path>     State file path (default output/state.json)
  --out <dir>        Output directory (default output)
  --dry-run          Fetch and report without updating state or alerting
  --help             Show this help

Environment:
  ALERT_WEBHOOK_URL  Optional webhook that receives alert JSON when rules
                     fire. Read at run time only, never stored in the repo.
`;

export interface CliOptions {
  limit: number;
  statePath: string;
  outDir: string;
  dryRun: boolean;
  help: boolean;
}

export function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    limit: 500,
    statePath: "output/state.json",
    outDir: "output",
    dryRun: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--limit" || arg === "--state" || arg === "--out") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) throw new Error(`${arg} requires a value`);
      index += 1;
      if (arg === "--limit") {
        const limit = Number(value);
        if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
          throw new Error(`--limit must be an integer between 1 and 1000, got "${value}"`);
        }
        options.limit = limit;
      } else if (arg === "--state") options.statePath = value;
      else options.outDir = value;
    } else {
      throw new Error(`unknown argument "${arg}"`);
    }
  }
  return options;
}

async function main(): Promise<void> {
  let options: CliOptions;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    console.log(USAGE);
    return;
  }
  try {
    const summary = await runAutomation({
      limit: options.limit,
      statePath: options.statePath,
      outDir: options.outDir,
      dryRun: options.dryRun,
      webhookUrl: process.env.ALERT_WEBHOOK_URL ?? null,
    });
    console.log(
      `Done: fetched ${summary.fetched}, new ${summary.newReports}, duplicates skipped ${summary.duplicatesSkipped}, alerts ${summary.alerts.length}. Digest written to ${options.outDir}/.`,
    );
  } catch (error) {
    log("error", "run_failed", { message: error instanceof Error ? error.message : String(error) });
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
