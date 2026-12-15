// Unit tests use tiny, clearly labelled test-only fixtures to check parsing,
// alert, state and CLI logic. No metric in the README comes from these
// fixtures; every reported number comes from a live run against openFDA.
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { evaluateAlerts } from "../src/alerts.ts";
import { parseArgs } from "../src/cli.ts";
import { renderDigest } from "../src/digest.ts";
import { normaliseReport, parseCompactDate, topCounts } from "../src/normalise.ts";
import { buildUrl, fetchLatestReports } from "../src/openfda.ts";
import { runAutomation } from "../src/run.ts";
import { emptyState, loadState, partitionNew, saveState } from "../src/state.ts";
import { DEFAULT_THRESHOLDS } from "../src/types.ts";

function fixtureReport(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    unique_aer_id_number: id,
    original_receive_date: "20260626",
    onset_date: "20260620",
    serious_ae: "true",
    type_of_information: "Safety Issue",
    animal: { species: "Dog", breed: { breed_component: "Test breed" } },
    reaction: [{ veddra_term_name: "Vomiting" }],
    outcome: [{ medical_status: "Ongoing" }],
    drug: [{ brand_name: "TestBrand", active_ingredients: [{ name: "TestIngredient" }] }],
    ...overrides,
  };
}

function stubFetch(results: unknown[], total = 999) {
  return async () => ({
    ok: true,
    status: 200,
    json: async () => ({ meta: { last_updated: "2026-10-05", results: { total } }, results }),
  });
}

test("parseCompactDate accepts real dates and rejects impossible ones", () => {
  assert.equal(parseCompactDate("20260626"), "2026-06-26");
  assert.equal(parseCompactDate("20260230"), null);
  assert.equal(parseCompactDate("26-06-2026"), null);
  assert.equal(parseCompactDate(null), null);
});

test("normaliseReport extracts fields and records data-quality issues", () => {
  const report = normaliseReport(fixtureReport("TEST-1"));
  assert.equal(report?.species, "Dog");
  assert.equal(report?.serious, true);
  assert.deepEqual(report?.reactions, ["Vomiting"]);
  assert.deepEqual(report?.issues, []);

  const sparse = normaliseReport(fixtureReport("TEST-2", { animal: {}, serious_ae: undefined, drug: [] }));
  assert.equal(sparse?.species, null);
  assert.ok(sparse?.issues.includes("missing_species"));
  assert.ok(sparse?.issues.includes("missing_drugs"));

  assert.equal(normaliseReport({ original_receive_date: "20260626" }), null);
  assert.equal(normaliseReport(null), null);
});

test("topCounts sorts by count then name and honours the limit", () => {
  assert.deepEqual(topCounts(["b", "a", "b", "c", "a", "b"], 2), [["b", 3], ["a", 2]]);
});

test("buildUrl validates the limit", () => {
  assert.match(buildUrl(10), /limit=10/);
  assert.throws(() => buildUrl(0), /between 1 and 1000/);
  assert.throws(() => buildUrl(1001), /between 1 and 1000/);
});

test("fetchLatestReports retries retryable failures then succeeds", async () => {
  let calls = 0;
  const fetchFn = async () => {
    calls += 1;
    if (calls < 3) return { ok: false, status: 503, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ meta: { results: { total: 1 } }, results: [{}] }) };
  };
  const result = await fetchLatestReports(5, { fetchFn, backoffMs: 1 });
  assert.equal(result.attempts, 3);
  assert.equal(result.total, 1);
});

test("fetchLatestReports fails loudly on schema drift and error payloads", async () => {
  const drift = async () => ({ ok: true, status: 200, json: async () => ({ unexpected: true }) });
  await assert.rejects(fetchLatestReports(5, { fetchFn: drift, backoffMs: 1 }), /schema check/);
  const errorPayload = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ error: { code: "NOT_FOUND", message: "No matches found!" } }),
  });
  await assert.rejects(fetchLatestReports(5, { fetchFn: errorPayload, backoffMs: 1 }), /error payload/);
});

test("partitionNew is idempotent across runs and within a batch", () => {
  const first = partitionNew(["a", "b", "a"], new Set());
  assert.deepEqual(first.newIds, ["a", "b"]);
  assert.equal(first.duplicateCount, 1);
  const second = partitionNew(["a", "b"], new Set(first.newIds));
  assert.deepEqual(second.newIds, []);
  assert.equal(second.duplicateCount, 2);
});

test("state round-trips and corrupt state fails loudly", async () => {
  const dir = await mkdtemp(join(tmpdir(), "vet-state-"));
  const path = join(dir, "state.json");
  assert.deepEqual(await loadState(path), emptyState());
  await saveState(path, { version: 1, seenIds: ["a"], lastRunAt: "2026-12-15T00:00:00Z", totalRuns: 1 });
  assert.deepEqual((await loadState(path)).seenIds, ["a"]);
  await writeFile(path, "not json", "utf8");
  await assert.rejects(loadState(path), /corrupt JSON/);
});

test("alert rules fire on death outcomes, serious share, spikes and stale source", () => {
  const reports = [
    normaliseReport(fixtureReport("TEST-1", { outcome: [{ medical_status: "Died" }] })),
    normaliseReport(fixtureReport("TEST-2", { animal: {} })),
  ].filter((report) => report !== null);
  const alerts = evaluateAlerts(reports, { ...DEFAULT_THRESHOLDS, reactionSpike: 2 }, 90);
  const rules = alerts.map((alert) => alert.rule);
  assert.ok(rules.includes("death_outcomes"));
  assert.ok(rules.includes("serious_share"));
  assert.ok(rules.includes("reaction_spike"));
  assert.ok(rules.includes("missing_species_share"));
  assert.ok(rules.includes("stale_source"));
  assert.deepEqual(evaluateAlerts([], DEFAULT_THRESHOLDS, 1), []);
});

test("parseArgs rejects invalid input", () => {
  assert.equal(parseArgs(["--limit", "50", "--dry-run"]).limit, 50);
  assert.throws(() => parseArgs(["--limit", "0"]), /between 1 and 1000/);
  assert.throws(() => parseArgs(["--limit", "abc"]), /between 1 and 1000/);
  assert.throws(() => parseArgs(["--nope"]), /unknown argument/);
  assert.throws(() => parseArgs(["--state"]), /requires a value/);
});

test("runAutomation writes digest and summary, second run finds nothing new", async () => {
  const dir = await mkdtemp(join(tmpdir(), "vet-run-"));
  const options = {
    limit: 2,
    statePath: join(dir, "state.json"),
    outDir: join(dir, "out"),
    dryRun: false,
    fetchFn: stubFetch([fixtureReport("TEST-1"), fixtureReport("TEST-2")]),
  };
  const first = await runAutomation(options);
  assert.equal(first.newReports, 2);
  assert.equal(first.duplicatesSkipped, 0);
  const digest = renderDigest(first);
  assert.match(digest, /Veterinary safety daily digest/);
  assert.match(digest, /api\.fda\.gov/);
  const saved = JSON.parse(await readFile(join(dir, "out", "latest-summary.json"), "utf8"));
  assert.equal(saved.newReports, 2);

  const second = await runAutomation(options);
  assert.equal(second.newReports, 0);
  assert.equal(second.duplicatesSkipped, 2);
});

test("dry run does not update state", async () => {
  const dir = await mkdtemp(join(tmpdir(), "vet-dry-"));
  const statePath = join(dir, "state.json");
  const summary = await runAutomation({
    limit: 1,
    statePath,
    outDir: join(dir, "out"),
    dryRun: true,
    fetchFn: stubFetch([fixtureReport("TEST-9")]),
  });
  assert.equal(summary.newReports, 1);
  assert.deepEqual(await loadState(statePath), emptyState());
});

test("runAutomation fails loudly when the source yields no usable reports", async () => {
  const dir = await mkdtemp(join(tmpdir(), "vet-empty-"));
  await assert.rejects(
    runAutomation({
      limit: 1,
      statePath: join(dir, "state.json"),
      outDir: join(dir, "out"),
      dryRun: false,
      fetchFn: stubFetch([{ unexpected: true }]),
    }),
    /no usable reports/,
  );
});
