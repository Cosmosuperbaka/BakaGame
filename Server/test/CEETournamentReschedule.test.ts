// 站点管理员强行改动已经定下的赛程：先看清会作废什么，确认之后才改。
import { describe, expect, test } from "bun:test";
import {
  arrangeCEETournamentMatches,
  awardCEETournamentMatch,
  finishCEETournamentMatch,
  freezeCEETournamentMatch,
  removeCEETournamentMatch,
} from "../src/domain/tournament/CEETournamentArrangement";
import { changeCEETournamentStages } from "../src/domain/tournament/CEETournamentDirectory";
import {
  drawCEETournamentNow,
  planCEETournamentDraw,
  revealCEETournamentDraw,
  voidCEETournamentRound,
} from "../src/domain/tournament/CEETournamentDraws";
import {
  ceeTournamentScheduleOf,
  isCEETournamentLocked,
  type CEETournamentRecord,
} from "../src/domain/tournament/CEETournamentRecord";
import type { CEETournamentAuthority } from "../src/domain/tournament/CEETournamentReschedule";
import type { AppError } from "../src/domain/Errors";
import type { CEETournamentLoss, CEETournamentStage } from "../src/shared/CEETournament";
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

const TEAMS = entrantNames(8, "team");
const R1 = { stageId: "a", round: "r1" };
const R2 = { stageId: "a", round: "r2" };
const swiss = stageOf("a", "swiss", [seedsOf(TEAMS)], { wins: 2, losses: 2 }, { pairing: "draw" });
const final = stageOf("b", "single", [ranksOf("a", 1, 2)]);

const idsOf = (record: CEETournamentRecord) => record.matches.map(({ id }) => id);
const roundsOf = (record: CEETournamentRecord) => record.draws.map(({ round }) => round);
const arrange = (record: CEETournamentRecord, nodeId: string) =>
  arrangeCEETournamentMatches(
    record,
    [{ match: matchDraft(nodeContest(nodeId)), crew: ANY_CREW }],
    NOW,
    () => nodeId
  );
const begin = (record: CEETournamentRecord, nodeId: string) =>
  freezeCEETournamentMatch(arrange(record, nodeId), nodeId);
/** 签位在前的赢；`tied` 为真时只分出第一名，其余并列。 */
const play = (record: CEETournamentRecord, nodeId: string, tied = false) => {
  const playing = begin(record, nodeId);
  const { entrantIds } = playing.matches.at(-1)!;
  const [first, ...rest] = entrantIds;
  return finishCEETournamentMatch(playing, nodeId, {
    ranking: tied ? [[first!], rest] : entrantIds.map((entrantId) => [entrantId]),
    wins: entrantIds.map((entrantId) => Number(entrantId === first)),
    games: [],
    endedAt: NOW,
  });
};
/** 抽完两轮：第一轮打完，第二轮排了两场，头一场已经开打。 */
function halfway(): CEETournamentRecord {
  let record = withStages(tournamentWithTeams(8), swiss, final);
  record = drawCEETournamentNow(record, R1, NOW, seededRandom(3));
  for (const heat of [0, 1, 2, 3]) record = play(record, `a-r1-${heat}`);
  record = drawCEETournamentNow(record, R2, NOW, seededRandom(4));
  return arrange(begin(record, "a-r2-0"), "a-r2-2");
}
/** 先不确认：给出会作废什么；再确认一次照改。 */
function override(change: (authority: CEETournamentAuthority) => CEETournamentRecord) {
  let loss: CEETournamentLoss | null = null;
  try {
    change("admin");
  } catch (error) {
    const { code, details } = error as AppError;
    expect(code).toBe("FORCE_REQUIRED");
    loss = details as CEETournamentLoss;
  }
  const record = change("forced");
  // 留下来的都对得上，之后照常往下打。
  expect(() => ceeTournamentScheduleOf(record)).not.toThrow();
  return { loss, record };
}
const stages = (record: CEETournamentRecord, ...next: CEETournamentStage[]) =>
  override((authority) => changeCEETournamentStages(record, record.revision, next, authority));

describe("强行改动赛制", () => {
  test("赛事管理员改不动的，站点管理员看清会作废什么之后可以改", () => {
    const record = halfway();
    const seeded = { ...swiss, pairing: "seeded" } as const;
    expect(codeOf(() => changeCEETournamentStages(record, record.revision, [seeded, final]))).toBe(
      "TOURNAMENT_SCHEDULE_LOCKED"
    );
    const { loss, record: changed } = stages(record, seeded, final);
    // 原来的签都不作数了，按它排的对局跟着作废，打过的也不留。
    expect(loss!.draws).toEqual([R1, R2]);
    expect(loss!.matchIds.sort()).toEqual(idsOf(record).sort());
    expect(changed).toMatchObject({ draws: [], matches: [], revision: record.revision + 1 });
    expect(isCEETournamentLocked(changed)).toBe(true);
  });

  test("只作废对不上的：后面加的阶段、改的来源不碰前面打过的", () => {
    const record = halfway();
    const wide = { ...final, entries: [ranksOf("a", 1, 2, 3, 4)] };
    const { loss, record: changed } = stages(record, swiss, wide);
    // 什么都不用作废，也要他再确认一次。
    expect(loss).toEqual({ draws: [], matchIds: [] });
    expect([idsOf(changed), roundsOf(changed)]).toEqual([idsOf(record), roundsOf(record)]);
  });

  test("挪了去留线：在新线上仍并列的赛果、没约定在那里分先后就开打的，都要作废", () => {
    const brawl = (keep: number) =>
      stageOf("a", "single", [seedsOf(entrantNames(9, "team"))], { size: 3, keep });
    let record = withStages(tournamentWithTeams(9), brawl(1));
    record = begin(play(play(record, "a-u1-0"), "a-u1-1", true), "a-u1-2");
    const { loss, record: changed } = stages(record, brawl(2));
    expect(loss).toEqual({ draws: [], matchIds: ["a-u1-1", "a-u1-2"] });
    // 名次分得清清楚楚的那一场照新的线算，留下两方。
    expect(idsOf(changed)).toEqual(["a-u1-0"]);
    // 挪回去又只要分出第一名，原来的赛果都留得住。
    const back = stages(play(changed, "a-u1-1"), brawl(1));
    expect(back.loss).toEqual({ draws: [], matchIds: [] });
  });

  test("只改名字与规则不算强行改动，不用确认", () => {
    const record = halfway();
    const renamed = [{ ...swiss, name: "小组赛" }, final];
    const saved = changeCEETournamentStages(record, record.revision, renamed, "admin");
    expect(saved.stages[0]!.name).toBe("小组赛");
    expect(saved.matches).toHaveLength(record.matches.length);
  });

  test("换掉种子：这一轮的签作废；抽签改成手动排，抽完的照用，没抽完与约好的作废", () => {
    const manual = { ...swiss, pairing: "manual" } as const;
    const drawn = halfway();
    const kept = stages(drawn, manual, final);
    expect(kept.loss).toEqual({ draws: [], matchIds: [] });
    expect(roundsOf(kept.record)).toEqual(["r1", "r2"]);
    const live = { reveal: "manual", at: NOW + HOUR } as const;
    const fresh = withStages(tournamentWithTeams(8), swiss, final);
    const planned = planCEETournamentDraw(fresh, R1, live, NOW);
    const half = revealCEETournamentDraw(planned, R1, 0, NOW + HOUR, seededRandom(1));
    for (const record of [planned, half])
      expect(stages(record, manual, final)).toMatchObject({
        loss: { draws: [R1], matchIds: [] },
        record: { draws: [] },
      });
    // 还是抽签、这一轮也还在的，约好的不动。
    const later = { ...final, format: { ...final.format, bestOf: 5 } } as CEETournamentStage;
    expect(roundsOf(stages(planned, swiss, later).record)).toEqual(["r1"]);
    const swapped = { ...swiss, entries: [seedsOf([...TEAMS].reverse())] };
    expect(roundsOf(stages(half, swapped, final).record)).toEqual(["r1"]);
    const fewer = { ...swiss, entries: [seedsOf(TEAMS.slice(0, 6))] };
    expect(stages(half, fewer, final).record.draws).toEqual([]);
  });

  test("拿着旧版本来改的照样拒绝", () => {
    const record = halfway();
    for (const authority of ["admin", "forced"] as const)
      expect(codeOf(() => changeCEETournamentStages(record, 1, [swiss], authority))).toBe(
        "TOURNAMENT_CHANGED"
      );
  });
});

describe("强行作废抽签与对局", () => {
  test("作废一轮抽签：按它排的对局跟着作废，前面的不动，之后可以重抽", () => {
    const record = halfway();
    const second = override((authority) =>
      voidCEETournamentRound(record, R2, authority as "admin" | "forced")
    );
    // 只列跟着作废的，他点名要作废的那一轮不用再说一遍。
    expect(second.loss).toEqual({ draws: [], matchIds: ["a-r2-0", "a-r2-2"] });
    expect(idsOf(second.record)).toEqual(["a-r1-0", "a-r1-1", "a-r1-2", "a-r1-3"]);
    expect(codeOf(() => drawCEETournamentNow(second.record, R2, NOW, seededRandom(9)))).toBeNull();
    const first = override((authority) =>
      voidCEETournamentRound(record, R1, authority as "admin" | "forced")
    );
    expect(first.record).toMatchObject({ draws: [], matches: [] });
    expect(codeOf(() => voidCEETournamentRound(first.record, R1, "forced"))).toBe("DRAW_NOT_FOUND");
  });

  test("删掉打过的一场：后面用到它的签与对局跟着作废，同一轮的别场不动", () => {
    const record = halfway();
    expect(codeOf(() => removeCEETournamentMatch(record, "a-r1-0"))).toBe("MATCH_STARTED");
    const { loss, record: removed } = override((authority) =>
      removeCEETournamentMatch(record, "a-r1-0", authority)
    );
    expect(loss).toEqual({ draws: [R2], matchIds: ["a-r2-0", "a-r2-2"] });
    expect(idsOf(removed)).toEqual(["a-r1-1", "a-r1-2", "a-r1-3"]);
    expect(codeOf(() => arrange(removed, "a-r1-0"))).toBeNull();
    // 没开打、后面也没人用的，不用确认。
    expect(idsOf(removeCEETournamentMatch(record, "a-r2-2", "admin"))).not.toContain("a-r2-2");
  });

  test("改判打过的一场：影响不到后面的直接改，影响得到的确认后作废后面的", () => {
    const record = halfway();
    const { entrantIds } = record.matches[0]!;
    const award = (ranking: string[]) => ({
      ranking: ranking.map((entrantId) => [entrantId]),
      note: "赛后复核",
      by: ["站点管理员"],
    });
    const judge = (ranking: string[], authority: CEETournamentAuthority) =>
      awardCEETournamentMatch(record, "a-r1-0", award(ranking), null, NOW, authority);
    expect(codeOf(() => judge([...entrantIds], "admin"))).toBeNull();
    const { loss, record: judged } = override((authority) =>
      judge([...entrantIds].reverse(), authority)
    );
    expect(loss).toEqual({ draws: [R2], matchIds: ["a-r2-0", "a-r2-2"] });
    expect(judged.matches[0]!.result!.ranking[0]).toEqual([entrantIds[1]!]);
  });
});
