import { CEEPrivateMatchBP } from "../src/application/CEEPrivateMatchBP";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { CEEPrivateMatchRuntime } from "../src/application/CEEPrivateMatchRuntime";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { createCEEMatchRoster } from "../src/domain/CEEMatchRoster";
import { createDefaultCEESettings } from "../src/shared/Index";
import { character } from "./CEENativeFixtures";

const matchId = "durable-duel";
const seats = [
  { userId: "a", seatId: "sa", name: "A", teamId: "left" },
  { userId: "b", seatId: "sb", name: "B", teamId: "right" },
];
const roster = createCEEMatchRoster({
  matchId,
  ownerUserId: "o",
  refereeUserIds: [],
  entrants: seats,
});
const access = new CEEPrivateMatchAccess(
  { currentUserId: async (h) => h.get("fixture") },
  () => roster
);
const h = (id: string) => new Headers({ fixture: id });
const fixture = (
  store: CEEPrivateMatchRuntimeStore,
  mode: "create" | "restore",
  rosterVersion = "roster-v1"
) =>
  new CEEPrivateMatchRuntime({
    matchId,
    roomId: "durable-room",
    seats,
    access,
    pickAnswer: async () => character(1),
    getCharacter: async (id) => character(id),
    settings: { ...createDefaultCEESettings(2026), timeLimit: 0, syncMode: false },
    catalog: {
      version: "series-v1",
      seriesKeyFor: (id) => (id === 1 ? "private-exact" : id === 2 ? "private-a" : "private-b"),
      displayNameForSeries: (key) =>
        key === "private-a"
          ? "Reviewed A"
          : key === "private-exact"
            ? "Reviewed Answer"
            : undefined,
    },
    duel: { teams: ["left", "right"] },
    checkpoint: { store, mode, rosterVersion },
  });
const file = () => join(mkdtempSync(join(tmpdir(), "cee-runtime-native-")), "runtime.db");

test("duel only projects effective opening locks; never infer a hidden answer from a newly settled game", async () => {
  const path = file(),
    db = new CEEPrivateMatchRuntimeStore({ path, create: true });
  try {
    let active = fixture(db, "create");
    const read = () => active.broadcastSource().duelBP;
    const empty: NonNullable<ReturnType<typeof read>> = {
      epoch: 0,
      sides: [
        { count: 0, names: [], recent: [] },
        { count: 0, names: [], recent: [] },
      ],
    };
    expect(read()).toEqual(empty);
    const q = (await active.open(h("o")))!.roundId!;
    expect(await active.guess(h("a"), q, 2)).not.toBeNull();
    expect(await active.guess(h("a"), q, 1)).not.toBeNull();
    expect(read()).toEqual(empty);
    expect(await active.guess(h("b"), q, 3)).not.toBeNull();
    expect(await active.guess(h("b"), q, 1)).not.toBeNull();
    expect(read()).toEqual(empty);
    active = fixture(db, "restore");
    expect(read()).toEqual(empty);
    const q2 = (await active.open(h("o")))!.roundId!;
    const visible: NonNullable<ReturnType<typeof read>> = {
      epoch: 0,
      sides: [
        {
          count: 2,
          names: ["Reviewed Answer", "Reviewed A"],
          recent: ["Reviewed Answer", "Reviewed A"],
        },
        { count: 2, names: ["Reviewed Answer"], recent: ["Reviewed Answer", null] },
      ],
    };
    expect(read()).toEqual(visible);
    expect(JSON.stringify(read())).not.toContain("private-");
    active = fixture(db, "restore");
    expect(read()).toEqual(visible);
    expect(active.broadcastSource().duelSideForSeat("sa")).toBe(0);
    expect(active.broadcastSource().duelSideForSeat("sb")).toBe(1);
    expect(active.broadcastSource().duelSideForSeat("other")).toBeUndefined();
    await active.guess(h("a"), q2, 1);
    await active.guess(h("b"), q2, 1);
    const control = (await active.readAdjudication(h("o")))!,
      cmd = { roundId: q2, expectedRevision: control.revision, operationId: "reset-demo" };
    expect(await active.resetBP(h("a"), cmd)).toBeNull();
    expect(read()).toEqual(visible);
    expect(await active.resetBP(h("o"), cmd)).not.toBeNull();
    expect(read()).toEqual({ ...empty, epoch: 1 });
    active = fixture(db, "restore");
    expect(read()).toEqual({ ...empty, epoch: 1 });
  } finally {
    db.close();
    rmSync(dirname(path), { recursive: true, force: true });
  }
});

test("recent reflects first lock order with unknown entries, full vetted list exceeds twelve", async () => {
  const ledger = new CEEPrivateMatchBP(
    matchId,
    access,
    {
      version: "ordered",
      seriesKeyFor: (id) => String(id),
      displayNameForSeries: (key) => (key === "14" ? undefined : "Label " + key),
    },
    seats
  );
  ledger.open("q1", 999);
  for (let i = 1; i <= 16; i++) expect(await ledger.submit(h("a"), "q1", i, () => true)).toBe(true);
  ledger.close("q1", true);
  ledger.open("q2", 2);
  // Exact allowed exception from a very old series is not a new lock.
  expect(await ledger.submit(h("a"), "q2", 2, () => true)).toBe(true);
  ledger.close("q2", true);
  ledger.open("q3", 999);
  const view = ledger.duelOpeningBP(["left", "right"], 2, 0)!;
  expect(view.sides[0].count).toBe(16);
  expect(view.sides[0].names).toHaveLength(15);
  expect(view.sides[0].names.at(-1)).toBe("Label 1");
  expect(view.sides[0].recent).toEqual(["Label 16", "Label 15", null]);
  expect(view.sides[1]).toEqual({ count: 0, names: [], recent: [] });
});
