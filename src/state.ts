import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export interface AutomationState {
  version: 1;
  seenIds: string[];
  lastRunAt: string | null;
  totalRuns: number;
}

export function emptyState(): AutomationState {
  return { version: 1, seenIds: [], lastRunAt: null, totalRuns: 0 };
}

export async function loadState(path: string): Promise<AutomationState> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyState();
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`state file ${path} is corrupt JSON; refusing to continue and risk duplicate alerts`);
  }
  const state = parsed as Partial<AutomationState>;
  if (state.version !== 1 || !Array.isArray(state.seenIds) || !state.seenIds.every((id) => typeof id === "string")) {
    throw new Error(`state file ${path} failed schema check; refusing to continue`);
  }
  return {
    version: 1,
    seenIds: state.seenIds,
    lastRunAt: typeof state.lastRunAt === "string" ? state.lastRunAt : null,
    totalRuns: typeof state.totalRuns === "number" ? state.totalRuns : 0,
  };
}

export async function saveState(path: string, state: AutomationState): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tempPath = `${path}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  await rename(tempPath, path);
}

export function partitionNew(
  ids: string[],
  seen: Set<string>,
): { newIds: string[]; duplicateCount: number } {
  const newIds: string[] = [];
  const inBatch = new Set<string>();
  let duplicateCount = 0;
  for (const id of ids) {
    if (seen.has(id) || inBatch.has(id)) {
      duplicateCount += 1;
    } else {
      inBatch.add(id);
      newIds.push(id);
    }
  }
  return { newIds, duplicateCount };
}
