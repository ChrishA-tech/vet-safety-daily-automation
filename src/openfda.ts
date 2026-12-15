export const SOURCE_BASE = "https://api.fda.gov/animalandveterinary/event.json";

export interface FetchResult {
  url: string;
  retrievedAt: string;
  lastUpdated: string | null;
  total: number;
  results: unknown[];
  attempts: number;
}

export type FetchFn = (url: string, init: { signal: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export function buildUrl(limit: number): string {
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
    throw new Error(`limit must be an integer between 1 and 1000, got ${limit}`);
  }
  const params = new URLSearchParams({
    limit: String(limit),
    sort: "original_receive_date:desc",
  });
  return `${SOURCE_BASE}?${params.toString()}`;
}

function validatePayload(payload: unknown): { lastUpdated: string | null; total: number; results: unknown[] } {
  if (typeof payload !== "object" || payload === null) {
    throw new Error("source payload is not an object");
  }
  const body = payload as Record<string, unknown>;
  if ("error" in body) {
    throw new Error(`source returned an error payload: ${JSON.stringify(body.error)}`);
  }
  const meta = body.meta as Record<string, unknown> | undefined;
  const resultsMeta = meta?.results as Record<string, unknown> | undefined;
  if (!meta || !resultsMeta || typeof resultsMeta.total !== "number" || !Array.isArray(body.results)) {
    throw new Error("source payload failed schema check: expected meta.results.total and results array");
  }
  return {
    lastUpdated: typeof meta.last_updated === "string" ? meta.last_updated : null,
    total: resultsMeta.total,
    results: body.results,
  };
}

export async function fetchLatestReports(
  limit: number,
  options: { fetchFn?: FetchFn; maxAttempts?: number; timeoutMs?: number; backoffMs?: number } = {},
): Promise<FetchResult> {
  const fetchFn: FetchFn = options.fetchFn ?? ((url, init) => fetch(url, init));
  const maxAttempts = options.maxAttempts ?? 3;
  const timeoutMs = options.timeoutMs ?? 30000;
  const backoffMs = options.backoffMs ?? 500;
  const url = buildUrl(limit);
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const response = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (response.status === 429 || response.status >= 500) {
        throw new Error(`source returned retryable HTTP ${response.status}`);
      }
      if (!response.ok) {
        throw new Error(`source returned HTTP ${response.status}`);
      }
      const payload = await response.json();
      const validated = validatePayload(payload);
      return {
        url,
        retrievedAt: new Date().toISOString(),
        lastUpdated: validated.lastUpdated,
        total: validated.total,
        results: validated.results,
        attempts: attempt,
      };
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      const retryable = /retryable|fetch failed|timed out|timeout|abort/i.test(lastError.message);
      if (!retryable || attempt === maxAttempts) break;
      await sleep(backoffMs * 2 ** (attempt - 1));
    }
  }
  throw new Error(`failed to fetch live source after ${maxAttempts} attempt(s): ${lastError?.message ?? "unknown error"}`);
}
