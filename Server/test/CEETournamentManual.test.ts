// 主办方亲手排对阵：一轮一轮排、随时能改能收回，直到有对局按它安排。
import { describe, expect, test } from "bun:test";
import {
  arrangeCEETournamentMatches,
  awardCEETournamentMatch,
  ceeTournamentEntrantsOf,
  finishCEETournamentMatch,
  freezeCEETournamentMatch,
  removeCEETournamentMatch,
} from "../src/domain/tournament/CEETournamentArrangement";
import {
  drawCEETournamentNow,
  placeCEETournamentRound,
  planCEETournamentDraw,
} from "../src/domain/tournament/CEETournamentDraws";
import {
  ceeTournamentScheduleOf,
  type CEETournamentRecord,
} from "../src/domain/tournament/CEETournamentRecord";
import type { CEETournamentStage } from "../src/shared/CEETournament";
import {
  ANY_CREW,
  HOUR,
  matchDraft,
  nodeContest,
  TOURNAMENT_NOW as NOW,
  tournamentWithTeams,
  withStages,
} from "./support/CEETournamentRecords";
import {
  entrantNames,
  ranksOf,
  seededRandom,
  seedsOf,
  stageOf,
} from "./support/CEETournamentSimulator";
import { codeOf } from "./support/CodeOf";

const MANUAL = { pairing: "manual" } as const;
const teams = (...numbers: number[]) => numbers.map((number) => `team${number}`);
const place = (
  record: CEETournamentRecord,
  stageId: string,
  round: string,
  groups: string[][] | null
) => placeCEETournamentRound(record, { stageId, round }, groups, NOW);
const nodesOf = (record: CEETournamentRecord, stageId: string) =>
  ceeTournamentScheduleOf(record).stages.find(({ stage }) => stage.id === stageId)!.run.nodes;
const slotsOf = (record: CEETournamentRecord, stageId: string) =>
  nodesOf(record, stageId).map(({ slots }) => slots.map((slot) => slot.entrantId));
const arrange = (record: CEETournamentRecord, nodeId: string) =>
  arrangeCEETournamentMatches(
    record,
    [{ match: matchDraft(nodeContest(nodeId)), crew: ANY_CREW }],
    NOW,
    () => `m-${nodeId}`
  );
/** 从安排到打完；名次照给出的次序，没写的跟在后面。 */
const win = (record: CEETournamentRecord, nodeId: string, ...order: string[]) => {
  const id = `m-${nodeId}`;
  const playing = freezeCEETournamentMatch(arrange(record, nodeId), id);
  const { entrantIds } = playing.matches.find((match) => match.id === id)!;
  const rest = entrantIds.filter((entrantId) => !order.includes(entrantId));
  return finishCEETournamentMatch(playing, id, {
    ranking: [...order, ...rest].map((entrantId) => [entrantId]),
    wins: entrantIds.map((entrantId) => Number(entrantId === order[0])),
    games: [],
    endedAt: NOW,
  });
};
const cup = (count: number, ...stages: CEETournamentStage[]) =>
  withStages(tournamentWithTeams(count), ...stages);
const swiss = () =>
  cup(8, stageOf("a", "swiss", [seedsOf(entrantNames(8, "team"))], { wins: 2, losses: 2 }, MANUAL));
const FIRST = [teams(1, 2), teams(3, 4), teams(5, 6), teams(7, 8)];

describe("亲手排对阵", () => {
  test("排好当场进对阵图；没有对局按它安排之前随便改，也能收回", () => {
    const record = swiss();
    expect(nodesOf(record, "a").every((node) => node.status === "undrawn")).toBe(true);
    const placed = place(record, "a", "r1", FIRST);
    expect(slotsOf(placed, "a").slice(0, 4)).toEqual(FIRST);
    expect(nodesOf(placed, "a").slice(0, 4)).toMatchObject(FIRST.map(() => ({ status: "ready" })));
    const swapped = [teams(1, 8), teams(3, 4), teams(5, 6), teams(7, 2)];
    const changed = place(placed, "a", "r1", swapped);
    expect(changed.draws).toHaveLength(1);
    expect(slotsOf(changed, "a").slice(0, 4)).toEqual(swapped);
    expect(place(changed, "a", "r1", null).draws).toEqual([]);
  });

  test("人要恰好是这一轮的人，瑞士轮还只能在同战绩里排", () => {
    const record = swiss();
    const wrong = {
      少一个: [teams(1, 2), teams(3, 4), teams(5, 6), teams(7)],
      重复: [teams(1, 1), teams(3, 4), teams(5, 6), teams(7, 8)],
      生人: [["team1", "team9"], teams(3, 4), teams(5, 6), teams(7, 8)],
      少一场: FIRST.slice(1),
      多一场: [...FIRST, []],
    };
    for (const [what, groups] of Object.entries(wrong))
      expect([what, codeOf(() => place(record, "a", "r1", groups))]).toEqual([
        what,
        "DRAW_MISMATCH",
      ]);
    const placed = place(record, "a", "r1", FIRST);
    expect(codeOf(() => place(placed, "a", "r2", FIRST))).toBe("DRAW_NOT_READY");
    const played = [0, 1, 2, 3].reduce(
      (current, heat) => win(current, `a-r1-${heat}`, FIRST[heat]![0]!),
      placed
    );
    // 1、3、5、7 一胜，其余一败。
    const mixed = [teams(1, 2), teams(3, 4), teams(5, 6), teams(7, 8)];
    expect(codeOf(() => place(played, "a", "r2", mixed))).toBe("DRAW_MISMATCH");
    const second = [teams(1, 7), teams(3, 5), teams(2, 8), teams(4, 6)];
    expect(slotsOf(place(played, "a", "r2", second), "a").slice(4, 8)).toEqual(second);
  });

  test("已经有对局按它安排的，先删对局才能重排；开打了就改不动", () => {
    const arranged = arrange(place(swiss(), "a", "r1", FIRST), "a-r1-0");
    const swapped = [teams(1, 8), teams(3, 4), teams(5, 6), teams(7, 2)];
    // 没动到那一场的照样能改。
    const elsewhere = [teams(1, 2), teams(3, 5), teams(4, 6), teams(7, 8)];
    expect(codeOf(() => place(arranged, "a", "r1", elsewhere))).toBeNull();
    for (const groups of [swapped, null])
      expect(codeOf(() => place(arranged, "a", "r1", groups))).toBe("TOURNAMENT_SCHEDULE_LOCKED");
    const removed = removeCEETournamentMatch(arranged, "m-a-r1-0");
    expect(codeOf(() => place(removed, "a", "r1", swapped))).toBeNull();
    const playing = freezeCEETournamentMatch(arranged, "m-a-r1-0");
    expect(() => place(playing, "a", "r1", swapped)).toThrow("已经按现在的赛程开打");
  });

  test("前面的赛果要改判时，后面亲手排的先收回就行，不像抽签那样动不了", () => {
    let record = place(swiss(), "a", "r1", FIRST);
    for (const heat of [0, 1, 2, 3]) record = win(record, `a-r1-${heat}`, FIRST[heat]![0]!);
    const second = [teams(1, 7), teams(3, 5), teams(2, 8), teams(4, 6)];
    record = place(record, "a", "r2", second);
    const award = { ranking: [["team2"], ["team1"]], note: "判罚", by: ["裁判"] };
    const judge = (current: CEETournamentRecord) =>
      awardCEETournamentMatch(current, "m-a-r1-0", award, null, NOW);
    expect(() => judge(record)).toThrow("已经按现在的赛程排好了，先收回再改判");
    expect(codeOf(() => judge(place(record, "a", "r2", null)))).toBeNull();
  });

  test("没锁定、不用排的轮次，以及不是手动的阶段都不行；手动的阶段也不能抽签", () => {
    const { lockedAt: _lockedAt, ...open } = swiss();
    expect(codeOf(() => place(open, "a", "r1", FIRST))).toBe("TOURNAMENT_UNLOCKED");
    expect(codeOf(() => place(swiss(), "a", "r9", FIRST))).toBe("DRAW_NOT_FOUND");
    expect(codeOf(() => place(swiss(), "b", "r1", FIRST))).toBe("DRAW_NOT_FOUND");
    const seeds = seedsOf(entrantNames(4, "team"));
    for (const pairing of ["draw", "seeded"] as const)
      expect(
        codeOf(() =>
          place(cup(4, stageOf("a", "single", [seeds], {}, { pairing })), "a", "u1", [
            teams(1, 2),
            teams(3, 4),
          ])
        )
      ).toBe("DRAW_NOT_FOUND");
    const spot = { stageId: "a", round: "r1" };
    const live = { reveal: "auto", at: NOW + HOUR } as const;
    expect(codeOf(() => drawCEETournamentNow(swiss(), spot, NOW, seededRandom(1)))).toBe(
      "DRAW_NOT_FOUND"
    );
    expect(codeOf(() => planCEETournamentDraw(swiss(), spot, live, NOW))).toBe("DRAW_NOT_FOUND");
  });

  test("分组与循环也能亲手排：分组排的是谁在哪一组，两两循环排的是签位", () => {
    const seeds = [seedsOf(entrantNames(6, "team"))];
    const split = cup(6, stageOf("g", "split", seeds, { groups: 2 }, MANUAL));
    const groups = [teams(1, 2, 3), teams(4, 5, 6)];
    const [state] = ceeTournamentScheduleOf(place(split, "g", "p1", groups)).stages;
    expect(state!.run.drawings[0]!.groups).toEqual(groups);
    const league = cup(4, stageOf("l", "league", [seedsOf(entrantNames(4, "team"))], {}, MANUAL));
    const placed = place(league, "l", "g1", [teams(4, 3, 2, 1)]);
    expect(nodesOf(placed, "l").every((node) => node.status === "ready")).toBe(true);
    expect(nodesOf(place(league, "l", "g1", [teams(1, 2, 3, 4)]), "l")).not.toEqual(
      nodesOf(placed, "l")
    );
  });
});

/**
 * 九队：三场混战各出一名进胜者组，其余六队两两打一场；胜者组掉下来的两队与打赢的三队再分成
 * 一场混战、一场对决，决赛是胜者组第一与这两场的胜者，胜者组第一开局带分。
 */
test("混战与对决混着打，每一层都由主办方亲手排，从头走到决赛", () => {
  let record = cup(
    9,
    stageOf(
      "s1",
      "single",
      [seedsOf(entrantNames(9, "team"))],
      { size: 3, keep: 1, until: 3 },
      MANUAL
    ),
    stageOf("s2", "single", [ranksOf("s1", 1, 2, 3)], { size: 3, keep: 1 }),
    stageOf("s3", "single", [ranksOf("s1", 4, 5, 6, 7, 8, 9)], { until: 3, bestOf: 3 }, MANUAL),
    stageOf(
      "s4",
      "single",
      [ranksOf("s2", 2, 3), ranksOf("s3", 1, 2, 3)],
      { size: 3, keep: 1, until: 2, bestOf: 3 },
      MANUAL
    ),
    stageOf("s5", "single", [{ ...ranksOf("s2", 1), headStart: 10 }, ranksOf("s4", 1, 2)], {
      size: 3,
      keep: 1,
    })
  );
  record = place(record, "s1", "u1", [teams(2, 6, 8), teams(1, 5, 9), teams(3, 4, 7)]);
  for (const [heat, winner] of ["team2", "team1", "team4"].entries())
    record = win(record, `s1-u1-${heat}`, winner);
  // 只有一场的不用排，人齐了就能打。
  expect(slotsOf(record, "s2")[0]!.sort()).toEqual(teams(1, 2, 4));
  record = win(record, "s2-f1-0", "team1");
  record = place(record, "s3", "u1", [teams(8, 5), teams(3, 6), teams(9, 7)]);
  expect(nodesOf(record, "s3").map((node) => node.bestOf)).toEqual([3, 3, 3]);
  for (const [heat, winner] of ["team5", "team3", "team9"].entries())
    record = win(record, `s3-u1-${heat}`, winner);
  // 一场三方、一场两方，三局两胜只对两方的那一场起作用。
  record = place(record, "s4", "u1", [teams(3, 9, 2), teams(4, 5)]);
  record = win(record, "s4-u1-0", "team3");
  record = win(record, "s4-u1-1", "team4");
  const final = arrange(record, "s5-f1-0");
  const match = final.matches.at(-1)!;
  expect([...match.entrantIds].sort()).toEqual(teams(1, 3, 4));
  const entrants = ceeTournamentEntrantsOf(final, match);
  expect(entrants.find(({ id }) => id === "team1")).toMatchObject({ headStart: 10 });
  expect(entrants.filter(({ headStart }) => headStart !== undefined)).toHaveLength(1);
  const frozen = freezeCEETournamentMatch(final, match.id).matches.at(-1)!.frozen!;
  expect(frozen).toMatchObject({ entrants, bestOf: 1, cuts: [1] });
  const boards = ceeTournamentScheduleOf(win(record, "s5-f1-0", "team3")).boards;
  expect(boards).toHaveLength(1);
  expect(boards[0]!.rows.slice(0, 1)).toMatchObject([{ entrantId: "team3", from: 1, to: 1 }]);
});
