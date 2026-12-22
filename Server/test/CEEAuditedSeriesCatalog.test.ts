import { expect, test } from "bun:test";
import { importCEEAuditedSeriesCatalog } from "../src/domain/CEEAuditedSeriesCatalog";

const evidence = "https://review.example/source";
const rows = [
  { characterId: 1, relation: "main", seriesKey: "base", evidence },
  { characterId: 1, relation: "cameo", seriesKey: "guest", evidence },
  { characterId: 2, relation: "cameo", seriesKey: "base", evidence },
  { characterId: 3, relation: "main", seriesKey: "base", evidence },
  { characterId: 3, relation: "main", seriesKey: "different", evidence },
  { characterId: 4, relation: "unknown", seriesKey: null, evidence },
  { characterId: 5, relation: "main", seriesKey: "sequel-family", evidence },
] as const;
const manifest = { schemaVersion: 1, revision: "review-1", reviews: rows };

test("only affirmative uncontested main membership contributes a series lock", () => {
  const imported = importCEEAuditedSeriesCatalog(manifest);
  expect(imported.seriesKeyFor(1)).toBe("base");
  expect(imported.decisionFor(2)).toEqual({ status: "cameoOnly" });
  expect(imported.decisionFor(3)).toEqual({ status: "conflict" });
  expect(imported.decisionFor(4)).toEqual({ status: "unresolved" });
  expect(imported.decisionFor(999)).toEqual({ status: "unreviewed" });
  expect([2, 3, 4, 999].map((id) => imported.seriesKeyFor(id))).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
  expect(imported.coverage()).toMatchObject({ status: "unknown", counts: { total: 5, known: 2 } });
  expect(imported.coverage([1, 5])).toMatchObject({
    status: "complete",
    counts: { total: 2, known: 2 },
  });
  expect(imported.coverage([1, 2, 3, 4, 5, 999])).toMatchObject({
    status: "incomplete",
    counts: { total: 6, known: 2, conflict: 1, cameoOnly: 1, unresolved: 1, unreviewed: 1 },
  });
  expect(() => imported.coverage([1, 1])).toThrow("Invalid audited series scope");
});

test("audited pins are stable across row order and change with review meaning or evidence", () => {
  const imported = importCEEAuditedSeriesCatalog(manifest);
  expect(importCEEAuditedSeriesCatalog({ ...manifest, reviews: [...rows].reverse() }).version).toBe(
    imported.version
  );
  expect(
    importCEEAuditedSeriesCatalog({
      ...manifest,
      reviews: [...rows.slice(0, -1), { ...rows.at(-1), evidence: "https://review.example/other" }],
    }).version
  ).not.toBe(imported.version);
  expect(
    importCEEAuditedSeriesCatalog({
      ...manifest,
      reviews: [...rows.slice(0, -1), { ...rows.at(-1), seriesKey: "changed" }],
    }).version
  ).not.toBe(imported.version);
});

test("strict audited manifest rejects duplicate rows, unverifiable shape and noncanonical keys", () => {
  expect(() =>
    importCEEAuditedSeriesCatalog({ ...manifest, reviews: [...rows, rows[0]] })
  ).toThrow();
  expect(() =>
    importCEEAuditedSeriesCatalog({ ...manifest, reviews: [{ ...rows[0], extra: "not approved" }] })
  ).toThrow();
  expect(() =>
    importCEEAuditedSeriesCatalog({
      ...manifest,
      reviews: [{ ...rows[0], seriesKey: "not canonical" }],
    })
  ).toThrow();
  expect(() =>
    importCEEAuditedSeriesCatalog({
      ...manifest,
      reviews: [{ ...rows[0], evidence: "http://example.test" }],
    })
  ).toThrow();
  expect(() =>
    importCEEAuditedSeriesCatalog({
      ...manifest,
      reviews: [{ ...rows[0], evidence: "https://private:secret@example.test" }],
    })
  ).toThrow();
  expect(() =>
    importCEEAuditedSeriesCatalog({ ...manifest, reviews: [{ ...rows[0], relation: "unknown" }] })
  ).toThrow();
});

test("public display labels require reviewed enrollment and a separately pinned revision", () => {
  const old = importCEEAuditedSeriesCatalog(manifest),
    def = {
      schemaVersion: 2,
      revision: "review-2",
      reviews: rows,
      seriesLabels: [{ seriesKey: "base", name: "Reviewed name", evidence }],
    };
  expect(old.displayNameForSeries?.("base")).toBeUndefined();
  const cat = importCEEAuditedSeriesCatalog(def);
  expect(cat.displayNameForSeries?.("base")).toBe("Reviewed name");
  expect(cat.displayNameForSeries?.("guest")).toBeUndefined();
  expect(
    importCEEAuditedSeriesCatalog({
      ...def,
      seriesLabels: [{ ...def.seriesLabels[0]!, name: "Another name" }],
    }).version
  ).not.toBe(cat.version);
  expect(() =>
    importCEEAuditedSeriesCatalog({
      ...def,
      seriesLabels: [{ seriesKey: "never-reviewed", name: "Guess", evidence }],
    })
  ).toThrow();
});
