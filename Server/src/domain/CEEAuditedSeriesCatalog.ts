import { createHash } from "node:crypto";
import type { CEESeriesBPCatalog } from "./CEESeriesBP";

type Relation = "main" | "cameo" | "unknown";
type Decision =
  | Readonly<{ status: "known"; seriesKey: string }>
  | Readonly<{ status: "conflict" | "cameoOnly" | "unresolved" | "unreviewed" }>;

interface ReviewedRow {
  readonly characterId: number;
  readonly relation: Relation;
  readonly seriesKey: string | null;
  readonly evidence: string;
}

export interface CEEAuditedCoverageCounts {
  readonly total: number;
  readonly known: number;
  readonly conflict: number;
  readonly cameoOnly: number;
  readonly unresolved: number;
  readonly unreviewed: number;
}

export interface CEEAuditedSeriesPreflight {
  readonly catalogVersion: string;
  readonly status: "complete" | "incomplete" | "unknown";
  readonly counts: CEEAuditedCoverageCounts;
}

export interface CEEAuditedSeriesCatalog extends CEESeriesBPCatalog {
  readonly decisionFor: (characterId: number) => Decision;
  readonly coverage: (scopeCharacterIds?: readonly number[]) => CEEAuditedSeriesPreflight;
}

const MAX_ROWS = 50_000;
const revisionTag = /^[A-Za-z0-9_-]{1,40}$/u;
const seriesTag = /^[a-z0-9][a-z0-9._:-]{0,79}$/u;
const characterId = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const exactly = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  !!value &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key));
const unreviewed = Object.freeze({ status: "unreviewed" } as const);

function reviewedEvidence(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > 320 || value.trim() !== value)
    throw new TypeError("Invalid series evidence");
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.hash || url.search)
      throw new Error("Invalid series evidence URL");
    return url.href;
  } catch {
    throw new TypeError("Invalid series evidence");
  }
}

function parseReviewedRow(value: unknown): ReviewedRow {
  if (
    !exactly(value, ["characterId", "relation", "seriesKey", "evidence"]) ||
    !characterId(value.characterId)
  )
    throw new TypeError("Invalid series review");
  const { relation, seriesKey } = value;
  if (relation !== "main" && relation !== "cameo" && relation !== "unknown")
    throw new TypeError("Invalid series review relation");
  if (
    relation === "unknown"
      ? seriesKey !== null
      : typeof seriesKey !== "string" || !seriesTag.test(seriesKey)
  )
    throw new TypeError("Invalid series review key");
  return {
    characterId: value.characterId,
    relation,
    seriesKey: seriesKey as string | null,
    evidence: reviewedEvidence(value.evidence),
  };
}

function determine(rows: readonly ReviewedRow[]): Decision {
  const primary = new Set(
    rows.filter(({ relation }) => relation === "main").map(({ seriesKey }) => seriesKey!)
  );
  if (primary.size > 1) return Object.freeze({ status: "conflict" });
  if (rows.some(({ relation }) => relation === "unknown"))
    return Object.freeze({ status: "unresolved" });
  const seriesKey = primary.values().next().value;
  return seriesKey !== undefined
    ? Object.freeze({ status: "known", seriesKey })
    : Object.freeze({ status: "cameoOnly" });
}

/**
 * Parse trusted, explicitly reviewed evidence. This checks shape and version, not the
 * truth of a source's claims. Never infer membership from names, tags, or appearance order.
 */
export function importCEEAuditedSeriesCatalog(value: unknown): CEEAuditedSeriesCatalog {
  if (
    !(
      (exactly(value, ["schemaVersion", "revision", "reviews"]) && value.schemaVersion === 1) ||
      (exactly(value, ["schemaVersion", "revision", "reviews", "seriesLabels"]) &&
        value.schemaVersion === 2)
    ) ||
    typeof value.revision !== "string" ||
    !revisionTag.test(value.revision) ||
    !Array.isArray(value.reviews) ||
    value.reviews.length > MAX_ROWS
  )
    throw new TypeError("Invalid audited series catalog");

  const grouped = new Map<number, ReviewedRow[]>();
  const canonical = new Set<string>();
  for (const raw of value.reviews as unknown[]) {
    const row = parseReviewedRow(raw);
    const key = JSON.stringify([row.characterId, row.relation, row.seriesKey, row.evidence]);
    if (canonical.has(key)) throw new TypeError("Duplicate audited series evidence");
    canonical.add(key);
    const group = grouped.get(row.characterId) ?? [];
    group.push(row);
    grouped.set(row.characterId, group);
  }
  const decisions = new Map([...grouped].map(([id, rows]) => [id, determine(rows)] as const));
  const labels = new Map<string, string>();
  const labelFacts: string[] = [];
  if (value.schemaVersion === 2) {
    if (!Array.isArray(value.seriesLabels) || value.seriesLabels.length > MAX_ROWS)
      throw new TypeError("Invalid audited series labels");
    const known = new Set(
      Array.from(decisions.values()).flatMap((d) => (d.status === "known" ? [d.seriesKey] : []))
    );
    for (const x of value.seriesLabels) {
      if (
        !exactly(x, ["seriesKey", "name", "evidence"]) ||
        typeof x.seriesKey !== "string" ||
        !known.has(x.seriesKey) ||
        labels.has(x.seriesKey) ||
        typeof x.name !== "string" ||
        x.name !== x.name.trim() ||
        !x.name ||
        x.name.length > 80 ||
        /[\p{Cc}\p{Cf}]/u.test(x.name)
      )
        throw new TypeError("Invalid audited series label");
      labels.set(x.seriesKey, x.name);
      labelFacts.push(JSON.stringify([x.seriesKey, x.name, reviewedEvidence(x.evidence)]));
    }
  }
  const version = `audit${value.schemaVersion}:${value.revision}:${createHash("sha256")
    .update(
      JSON.stringify(
        value.schemaVersion === 1
          ? [...canonical].sort()
          : [[...canonical].sort(), labelFacts.sort()]
      )
    )
    .digest("hex")}`;
  const decisionFor = (id: number): Decision => decisions.get(id) ?? unreviewed;

  const coverage = (scope?: readonly number[]): CEEAuditedSeriesPreflight => {
    if (
      scope !== undefined &&
      (!Array.isArray(scope) ||
        scope.length > MAX_ROWS ||
        !Array.from(scope).every(characterId) ||
        new Set(scope).size !== scope.length)
    )
      throw new TypeError("Invalid audited series scope");
    const counts = { total: 0, known: 0, conflict: 0, cameoOnly: 0, unresolved: 0, unreviewed: 0 };
    for (const id of scope ?? decisions.keys()) {
      counts.total++;
      counts[decisionFor(id).status]++;
    }
    return Object.freeze({
      catalogVersion: version,
      status:
        scope === undefined || !counts.total
          ? "unknown"
          : counts.known === counts.total
            ? "complete"
            : "incomplete",
      counts: Object.freeze(counts),
    });
  };
  return Object.freeze({
    version,
    decisionFor,
    displayNameForSeries: (key: string) => labels.get(key),
    coverage,
    seriesKeyFor: (id: number) => {
      const decision = decisionFor(id);
      return decision.status === "known" ? decision.seriesKey : undefined;
    },
  });
}
