import { expect, test } from "bun:test";
import {
  bindEliminationRoom,
  projectEliminationStage,
  settleEliminationRoom,
  type EliminationStage,
  type BracketSide,
} from "../src/domain/CEETournamentBracket";

function stage(count: number, resetFinal = true): EliminationStage {
  return {
    kind: "elimination",
    template: "doubleElimination",
    seeds: Array.from({ length: count }, (_, i) => "team-" + (i + 1)),
    bestOf: 3,
    finalBestOf: 5,
    resetFinal,
    bindings: [],
  };
}
function finish(current: EliminationStage, id: string, winner: BracketSide): EliminationStage {
  const match = projectEliminationStage(current)!.matches.find((m) => m.id === id)!;
  expect(match.status).toBe("ready");
  const bound = bindEliminationRoom(current, id, "room-" + id)!;
  expect(projectEliminationStage(bound)!.matches.find((m) => m.id === id)!.status).toBe(
    "scheduled"
  );
  const target = (match.bestOf + 1) / 2;
  return settleEliminationRoom(bound, "room-" + id, {
    winner,
    wins: winner === 0 ? [target, 1] : [1, target],
    revision: 10,
  })!;
}
test("four teams route actual results through upper, lower and grand final reset", () => {
  let s = stage(4);
  const first = projectEliminationStage(s)!;
  expect(first.matches.filter((m) => m.status === "ready").map((m) => m.teams)).toEqual([
    ["team-1", "team-4"],
    ["team-2", "team-3"],
  ]);
  expect(bindEliminationRoom(s, "U2-0", "premature")).toBeNull();
  s = finish(s, "U1-0", 0);
  s = finish(s, "U1-1", 1);
  expect(projectEliminationStage(s)!.matches.find((m) => m.id === "L1-0")!.teams).toEqual([
    "team-4",
    "team-2",
  ]);
  s = finish(s, "L1-0", 1);
  s = finish(s, "U2-0", 0);
  expect(projectEliminationStage(s)!.matches.find((m) => m.id === "L2-0")!.teams).toEqual([
    "team-2",
    "team-3",
  ]);
  s = finish(s, "L2-0", 0);
  expect(projectEliminationStage(s)!.matches.find((m) => m.id === "F1")!.teams).toEqual([
    "team-1",
    "team-2",
  ]);
  s = finish(s, "F1", 1);
  expect(projectEliminationStage(s)!.champion).toBeUndefined();
  expect(projectEliminationStage(s)!.matches.find((m) => m.id === "F2")!.status).toBe("ready");
  s = finish(s, "F2", 1);
  expect(projectEliminationStage(s)!.champion).toBe("team-2");
});
test("two through thirty-two seeds and byes never eliminate a team before two losses", () => {
  for (let size = 2; size <= 32; size++) {
    let s = stage(size);
    const losses = new Map(s.seeds.map((seed) => [seed, 0]));
    for (;;) {
      const v = projectEliminationStage(s)!;
      const next = v.matches.find((m) => m.status === "ready");
      if (!next) {
        expect(v.champion).toBeDefined();
        expect(
          v.matches.filter((m) => m.status === "pending" || m.status === "scheduled")
        ).toHaveLength(0);
        for (const team of s.seeds) expect(losses.get(team)).toBe(team === v.champion ? 0 : 2);
        break;
      }
      expect(next.teams.every(Boolean)).toBe(true);
      losses.set(next.teams[1]!, losses.get(next.teams[1]!)! + 1);
      s = finish(s, next.id, 0);
    }
  }
});
test("optional final reset and strict series score verification", () => {
  let s = stage(2, false);
  const first = bindEliminationRoom(s, "U1-0", "room")!;
  expect(settleEliminationRoom(first, "room", { winner: 0, wins: [1, 0], revision: 1 })).toBeNull();
  expect(settleEliminationRoom(first, "room", { winner: 0, wins: [2, 2], revision: 1 })).toBeNull();
  expect(
    settleEliminationRoom(first, "foreign", { winner: 0, wins: [2, 0], revision: 1 })
  ).toBeNull();
  s = settleEliminationRoom(first, "room", { winner: 0, wins: [2, 0], revision: 1 })!;
  expect(settleEliminationRoom(s, "room", { winner: 1, wins: [1, 2], revision: 2 })).toBeNull();
  s = finish(s, "F1", 1);
  expect(projectEliminationStage(s)!.champion).toBe("team-2");
  expect(projectEliminationStage(s)!.matches.some((m) => m.id === "F2")).toBe(false);
});
