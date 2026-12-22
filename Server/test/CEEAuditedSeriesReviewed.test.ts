import { expect, test } from "bun:test";

import { importCEEAuditedSeriesCatalog } from "../src/domain/CEEAuditedSeriesCatalog";
import example from "./fixtures/CEEAuditedSeriesReviewed.example.json";

test("reviewed public metadata resolves seasons without merging a cameo into its host work", () => {
  const catalog = importCEEAuditedSeriesCatalog(example);
  expect(catalog.seriesKeyFor(19529)).toBe("date-a-live");
  expect(catalog.seriesKeyFor(44333)).toBe("date-a-live");
  expect(catalog.seriesKeyFor(10596)).toBe("fate-stay-night");
  expect(catalog.seriesKeyFor(1667)).toBe("lucky-star");
  expect(catalog.seriesKeyFor(10452)).toBeUndefined();
  expect(catalog.decisionFor(10452)).toEqual({ status: "cameoOnly" });
  expect(catalog.coverage([19529, 44333, 10596, 1667, 10452])).toMatchObject({
    status: "incomplete",
    counts: { total: 5, known: 4, cameoOnly: 1, conflict: 0, unresolved: 0, unreviewed: 0 },
  });
  expect(catalog.coverage().status).toBe("unknown");
});

test("the reviewed example is metadata-only and rejects unsupported schema or extra payloads", () => {
  const evidenceHosts = new Set([
    "date-a-live-anime.com",
    "date-a-live4th-anime.com",
    "date-a-live5th-anime.com",
    "bangumi.tv",
    "www.fatestaynightusa.com",
    "www.kyotoanimation.co.jp",
    "www.b-ch.com",
  ]);
  expect(
    example.reviews.every((entry) => evidenceHosts.has(new URL(entry.evidence).hostname))
  ).toBe(true);
  expect(() => importCEEAuditedSeriesCatalog({ ...example, schemaVersion: 2 })).toThrow();
  expect(() =>
    importCEEAuditedSeriesCatalog({
      ...example,
      reviews: [{ ...example.reviews[0], description: "unexpected payload" }],
    })
  ).toThrow();
});
