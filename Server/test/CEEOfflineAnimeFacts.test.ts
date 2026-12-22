import { expect, test } from "bun:test";
import { buildCEEFeedback } from "../src/domain/CEERules";
import { createDefaultCEESettings } from "../src/shared/Index";
import {
  makeOfflineData,
  offlineCast,
  offlineCatalog,
  offlineLookupRows,
} from "./support/CEEOfflineAnimeDirectory";

const card = (id: number) => offlineCast.find((c) => c.id === id)!;
const compare = (a: number, b: number) =>
  buildCEEFeedback(card(a), card(b), {
    ...createDefaultCEESettings(2026),
    subjectTagNum: 5,
    characterTagNum: 5,
  });

test("shared subject tag across franchises is not a shared appearance or a shared BP key", () => {
  const r = compare(9101, 9201);
  expect(r.tags).toContainEqual({ text: "奇幻", kind: "subject", matched: true, hidden: false });
  expect(r.tags).toContainEqual({ text: "异世界", kind: "subject", matched: false, hidden: false });
  expect(r.sharedAppearances).toEqual([]);
  expect(offlineCatalog.seriesKeyFor(9101)).not.toBe(offlineCatalog.seriesKeyFor(9201));
});

test("two named TV seasons coexist with one series; cast facts are not synthetic verdicts", () => {
  const r = compare(9301, 9302);
  expect(r.sharedAppearances.map((a) => a.id)).toEqual([1424, 3774]);
  expect(r.tags).toContainEqual({
    text: "轻音部",
    kind: "character",
    matched: true,
    hidden: false,
  });
  expect(r.tags).toContainEqual({ text: "吉他", kind: "character", matched: false, hidden: false });
  expect(r.extraTags.find((s) => s.section === "导演")?.tags).toEqual([
    { text: "山田尚子", matched: true },
  ]);
  expect(offlineCatalog.seriesKeyFor(9301)).toBe(offlineCatalog.seriesKeyFor(9302));
  expect(compare(9203, 9204).tags).toContainEqual({
    text: "水橋かおり",
    kind: "voice",
    matched: true,
    hidden: false,
  });
});
test("catalog has stable public work IDs and finite known cast", async () => {
  expect(offlineCast).toHaveLength(10);
  expect(new Set(offlineCast.flatMap((c) => c.appearances.map((a) => a.id))).size).toBe(4);
  expect(offlineCatalog.seriesKeyFor(999999999)).toBeUndefined();
  expect((await makeOfflineData().searchCharacters("轻音少女 第二季")).map((c) => c.id)).toEqual([
    9301, 9302, 9303,
  ]);
});

test("public search feed is only names, IDs and credited work names/IDs at every level", () => {
  expect(offlineLookupRows.length).toBe(offlineCast.length);
  for (const row of offlineLookupRows) {
    expect(Object.keys(row).sort()).toEqual(["appearances", "id", "name", "nameCn"]);
    for (const work of row.appearances)
      expect(Object.keys(work).sort()).toEqual(["id", "name", "nameCn"]);
  }
});
