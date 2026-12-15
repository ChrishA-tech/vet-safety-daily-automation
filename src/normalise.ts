import type { VetReport } from "./types.ts";

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

export function parseCompactDate(value: string | null): string | null {
  if (!value || !/^\d{8}$/.test(value)) return null;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(4, 6));
  const day = Number(value.slice(6, 8));
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

export function normaliseReport(raw: unknown): VetReport | null {
  const record = asRecord(raw);
  const id = asString(record.unique_aer_id_number);
  const receivedDate = parseCompactDate(asString(record.original_receive_date));
  if (!id || !receivedDate) return null;

  const issues: string[] = [];
  const animal = asRecord(record.animal);
  const species = asString(animal.species);
  if (!species) issues.push("missing_species");
  const breed = asString(asRecord(animal.breed).breed_component);

  const seriousRaw = asString(record.serious_ae);
  const serious = seriousRaw === "true" ? true : seriousRaw === "false" ? false : null;
  if (serious === null) issues.push("missing_serious_flag");

  const onsetDate = parseCompactDate(asString(record.onset_date));
  if (!onsetDate) issues.push("missing_or_invalid_onset_date");

  const reactions = (Array.isArray(record.reaction) ? record.reaction : [])
    .map((item) => asString(asRecord(item).veddra_term_name))
    .filter((value): value is string => value !== null);
  if (reactions.length === 0) issues.push("missing_reactions");

  const outcomes = (Array.isArray(record.outcome) ? record.outcome : [])
    .map((item) => asString(asRecord(item).medical_status))
    .filter((value): value is string => value !== null);
  if (outcomes.length === 0) issues.push("missing_outcomes");

  const drugs = Array.isArray(record.drug) ? record.drug : [];
  if (drugs.length === 0) issues.push("missing_drugs");
  const brandNames: string[] = [];
  const activeIngredients: string[] = [];
  for (const drug of drugs) {
    const entry = asRecord(drug);
    const brand = asString(entry.brand_name);
    if (brand) brandNames.push(brand);
    const ingredients = Array.isArray(entry.active_ingredients) ? entry.active_ingredients : [];
    for (const ingredient of ingredients) {
      const name = asString(asRecord(ingredient).name);
      if (name) activeIngredients.push(name);
    }
  }
  if (brandNames.length === 0) issues.push("missing_brand_name");
  if (activeIngredients.length === 0) issues.push("missing_active_ingredients");

  return {
    id,
    receivedDate,
    onsetDate,
    species,
    breed,
    serious,
    typeOfInformation: asString(record.type_of_information),
    reactions,
    outcomes,
    activeIngredients,
    brandNames,
    drugCount: drugs.length,
    issues,
  };
}

export function topCounts(values: string[], limit = 10): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit);
}
