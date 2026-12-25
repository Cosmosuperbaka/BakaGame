import { describe, expect, test } from "bun:test";
import {
  arrangeCEETournamentMatches,
  finishCEETournamentMatch,
  freezeCEETournamentMatch,
} from "../src/domain/tournament/CEETournamentArrangement";
import { changeCEETournamentStages } from "../src/domain/tournament/CEETournamentDirectory";
import {
  advanceCEETournamentDraws,
  ceeTournamentDrawNextAt,
  ceeTournamentDrawRevealed,
  drawCEETournamentNow,
  nextCEETournamentDrawAt,
  planCEETournamentDraw,
  revealCEETournamentDraw,
} from "../src/domain/tournament/CEETournamentDraws";
import {
  ceeTournamentScheduleOf,
  type CEETournamentRecord,
} from "../src/domain/tournament/CEETournamentRecord";
import {
  CEE_TOURNAMENT_LIMITS as LIMITS,
  type CEETournamentStage,
} from "../src/shared/CEETournament";
import {
  ceeTournamentDrawOrder,
  ceeTournamentDrawRounds,
  ceeTournamentStageSize,
} from "../src/shared/CEETournamentPlan";
import {
  ANY_CREW,
  HOUR,
  TOURNAMENT_NOW as NOW,
  matchDraft,
  nodeContest,
  tournamentWithTeams,
} from "./support/CEETournamentRecords";
import {
  entrantNames,
  playTournament,
  seededRandom,
  seedsOf,
  stageOf,
} from "./support/CEETournamentSimulator";
import { codeOf } from "./support/CodeOf";

const DRAW = { pairing: "draw" } as const;
const FIRST = { stageId: "a", round: "r1" };
const SECOND = { stageId: "a", round: "r2" };
const LATER = NOW + HOUR;
const manual = { reveal: "manual", at: LATER } as const;
const auto = { reveal: "auto", at: LATER } as const;
const STEP = LIMITS.drawStepMs;

const withStages = (count: number, ...stages: CEETournamentStage[]) => {
  const teams = tournamentWithTeams(count);
  return changeCEETournamentStages(teams, teams.revision, stages);
};
/** 四队瑞士轮，两胜出线、两败淘汰，每轮抽签。 */
const swiss = () => {
  const teams = tournamentWithTeams(4);
  return changeCEETournamentStages(teams, teams.revision, [
    stageOf(
      "a",
      "swiss",
      [seedsOf(teams.teams.map((team) => team.id))],
      { wins: 2, losses: 2 },
      DRAW
    ),
  ]);
};
const drawOf = (record: CEETournamentRecord, round: string) =>
  record.draws.find((draw) => draw.round === round);
const nodesOf = (record: CEETournamentRecord, round: string) =>
  ceeTournamentScheduleOf(record).stages[0]!.run.nodes.filter((node) =>
    node.id.startsWith(`a-${round}-`)
  );
/** 把一轮里已经定下各方的场次都打完，签位靠前的赢。 */
const playRound = (record: CEETournamentRecord, round: string) =>
  nodesOf(record, round).reduce((current, { id, slots }) => {
    const [winner, loser] = slots.map((slot) => slot.entrantId!) as [string, string];
    const placed = arrangeCEETournamentMatches(
      current,
      [{ match: matchDraft(nodeContest(id)), crew: ANY_CREW }],
      NOW,
      () => `m-${id}`
    );
    return finishCEETournamentMatch(freezeCEETournamentMatch(placed, `m-${id}`), `m-${id}`, {
      ranking: [[winner], [loser]],
      wins: [1, 0],
      games: [],
      endedAt: NOW,
    });
  }, record);

describe("直接抽好公布", () => {
  test("抽完马上有对阵，抽过就不能重抽，也不能改约", () => {
    const record = swiss();
    expect(nodesOf(record, "r1").every((node) => node.status === "undrawn")).toBe(true);
    const drawn = drawCEETournamentNow(record, FIRST, NOW, seededRandom(7));
    expect(drawOf(drawn, "r1")).toMatchObject({ reveal: "instant", drawnAt: NOW, revealed: 4 });
    expect(nodesOf(drawn, "r1").every((node) => node.status === "ready")).toBe(true);
    const locked = [
      () => drawCEETournamentNow(drawn, FIRST, NOW, seededRandom(8)),
      () => planCEETournamentDraw(drawn, FIRST, manual, NOW),
      () => planCEETournamentDraw(drawn, FIRST, null, NOW),
    ];
    expect(locked.map(codeOf)).toEqual(["DRAW_LOCKED", "DRAW_LOCKED", "DRAW_LOCKED"]);
  });

  test("上一轮没打完，这一轮的人没齐，还不能抽", () => {
    const record = drawCEETournamentNow(swiss(), FIRST, NOW, seededRandom(7));
    const early = () => drawCEETournamentNow(record, SECOND, NOW, seededRandom(7));
    expect(codeOf(early)).toBe("DRAW_NOT_READY");
    const played = playRound(record, "r1");
    // 四队打完一轮，一胜组与一败组各只剩一场，谁对谁已经定了，不用再抽。
    expect(ceeTournamentDrawRounds(played.stages[0]!, 4)).toEqual(["r1"]);
    expect(nodesOf(played, "r2").every((node) => node.status === "ready")).toBe(true);
  });
});

describe("约好时间的直播抽签", () => {
  test("可以约、改约、取消；时间已过、这一轮不用抽都拦下；约了不影响赛程", () => {
    const record = swiss();
    const planned = planCEETournamentDraw(record, FIRST, manual, NOW);
    expect(drawOf(planned, "r1")).toMatchObject({ reveal: "manual", at: LATER, groups: null });
    expect(nodesOf(planned, "r1").every((node) => node.status === "undrawn")).toBe(true);
    const moved = planCEETournamentDraw(planned, FIRST, { ...auto, at: LATER + HOUR }, NOW);
    expect(moved.draws).toHaveLength(1);
    expect(planCEETournamentDraw(moved, FIRST, null, NOW).draws).toEqual([]);
    const past = () => planCEETournamentDraw(record, FIRST, { ...manual, at: NOW }, NOW);
    expect(codeOf(past)).toBe("INVALID_TIME");
    expect(codeOf(() => planCEETournamentDraw(record, SECOND, manual, NOW))).toBe("DRAW_NOT_FOUND");
    const seeded = withStages(
      4,
      stageOf("a", "swiss", [seedsOf(["team1", "team2", "team3", "team4"])])
    );
    expect(codeOf(() => planCEETournamentDraw(seeded, FIRST, manual, NOW))).toBe("DRAW_NOT_FOUND");
  });

  test("手动揭晓：没到点不能开；一次一签，连点不会多揭；揭完才有对阵", () => {
    const random = seededRandom(3);
    let record = planCEETournamentDraw(swiss(), FIRST, manual, NOW);
    const reveal = (revealed: number, now = LATER) =>
      revealCEETournamentDraw(record, FIRST, revealed, now, random);
    expect(codeOf(() => reveal(0, LATER - 1))).toBe("DRAW_NOT_READY");
    record = reveal(0);
    const { groups } = drawOf(record, "r1")!;
    expect(drawOf(record, "r1")).toMatchObject({ drawnAt: LATER, revealed: 1 });
    // 两个人同时点、或手快点了两下，带的都是同一个「已揭晓数」。
    expect(reveal(0)).toBe(record);
    for (const revealed of [1, 2]) record = reveal(revealed);
    expect(nodesOf(record, "r1").every((node) => node.status === "undrawn")).toBe(true);
    record = reveal(3);
    // 开始抽的那一刻就定下了全部结果，后面只是揭晓。
    expect(drawOf(record, "r1")!.groups).toEqual(groups);
    expect(nodesOf(record, "r1").map((node) => node.slots.map((slot) => slot.entrantId))).toEqual(
      groups!
    );
    expect(reveal(4)).toBe(record);
    expect(codeOf(() => revealCEETournamentDraw(swiss(), FIRST, 0, LATER, random))).toBe(
      "DRAW_NOT_FOUND"
    );
  });

  test("无人值守：到点自己开，隔一会儿揭一签，揭完落库；中途重启也接得上", () => {
    const planned = planCEETournamentDraw(swiss(), FIRST, auto, NOW);
    const advance = (record: CEETournamentRecord, now: number) =>
      advanceCEETournamentDraws(record, now, seededRandom(5));
    expect(nextCEETournamentDrawAt(planned, NOW)).toBe(LATER);
    expect(advance(planned, LATER - 1)).toBe(planned);
    const started = advance(planned, LATER + 20);
    const draw = drawOf(started, "r1")!;
    expect(draw).toMatchObject({ drawnAt: LATER + 20, revealed: 0 });
    const at = (steps: number) => draw.drawnAt! + steps * STEP;
    expect([0, 1, 2.5, 4, 40].map((steps) => ceeTournamentDrawRevealed(draw, at(steps)))).toEqual([
      0, 1, 2, 4, 4,
    ]);
    expect([0, 2.5, 3.9, 4, 40].map((steps) => ceeTournamentDrawNextAt(draw, at(steps)))).toEqual([
      at(1),
      at(3),
      at(4),
      null,
      null,
    ]);
    expect(ceeTournamentDrawNextAt(drawOf(planned, "r1")!, NOW)).toBeNull();
    expect(nextCEETournamentDrawAt(started, at(2.5))).toBe(at(3));
    // 都揭完了、还没落库的，马上再看一次。
    expect(nextCEETournamentDrawAt(started, at(40))).toBe(at(40));
    expect(advance(started, at(3))).toBe(started);
    // 停机很久再起来，直接补成揭完。
    const done = advance(started, at(40));
    expect(drawOf(done, "r1")!.revealed).toBe(4);
    expect(nextCEETournamentDrawAt(done, at(40))).toBeNull();
    expect(nodesOf(done, "r1").every((node) => node.status === "ready")).toBe(true);
    const byHand = () => revealCEETournamentDraw(planned, FIRST, 0, LATER, seededRandom(5));
    expect(codeOf(byHand)).toBe("DRAW_NOT_FOUND");
  });

  test("到点了人还没齐就先等着，人齐了马上开", () => {
    const ids = entrantNames(8, "team");
    const teams = tournamentWithTeams(8);
    let record = changeCEETournamentStages(teams, teams.revision, [
      stageOf("a", "swiss", [seedsOf(ids)], { wins: 2, losses: 2 }, DRAW),
    ]);
    record = drawCEETournamentNow(record, FIRST, NOW, seededRandom(1));
    record = planCEETournamentDraw(record, SECOND, auto, NOW);
    expect(advanceCEETournamentDraws(record, LATER, seededRandom(1))).toBe(record);
    expect(nextCEETournamentDrawAt(record, LATER)).toBeNull();
    record = playRound(record, "r1");
    expect(nextCEETournamentDrawAt(record, LATER)).toBe(LATER);
    const drawn = advanceCEETournamentDraws(record, LATER, seededRandom(1));
    // 一胜组只和一胜组打。
    const winners = new Set(nodesOf(record, "r1").map((node) => node.slots[0]!.entrantId));
    for (const pair of drawOf(drawn, "r2")!.groups!)
      expect(new Set(pair.map((id) => winners.has(id))).size).toBe(1);
  });
});

test("列出的抽签轮次与真正打下来要抽的一致", () => {
  const seeds = (count: number) => [seedsOf(entrantNames(count))];
  const stages = [
    stageOf("a", "single", seeds(8), {}, DRAW),
    stageOf("a", "double", seeds(8), {}, DRAW),
    stageOf("a", "single", seeds(9), { size: 3 }, DRAW),
    stageOf("a", "swiss", seeds(8), { wins: 3, losses: 3 }, DRAW),
    stageOf("a", "swiss", seeds(16), { wins: 2, losses: 2 }, DRAW),
    stageOf("a", "league", seeds(6), {}, DRAW),
    stageOf("a", "league", seeds(8), { size: 4, legs: 3, points: [3, 2, 1, 0] }, DRAW),
    stageOf("a", "split", seeds(8), {}, DRAW),
  ];
  for (const stage of stages) {
    const { draws } = playTournament([stage], { random: seededRandom(11) });
    const rounds = [...draws.keys()].map((key) => key.slice("a-".length)).sort();
    const listed = ceeTournamentDrawRounds(stage, ceeTournamentStageSize(stage));
    // 瑞士轮后几轮的组可能只剩一场而不用抽，所以列出来的可以多、不能少。
    expect(rounds.filter((round) => !listed.includes(round))).toEqual([]);
    expect(rounds.length).toBeGreaterThan(0);
  }
});

test("分组一档一档揭晓、轮流进各组，其余抽满一场再抽下一场", () => {
  const groups = [["a", "b"], ["c", "d"], ["e"]];
  expect(ceeTournamentDrawOrder("split", groups)).toEqual([
    [0, 0],
    [1, 0],
    [2, 0],
    [0, 1],
    [1, 1],
  ]);
  expect(ceeTournamentDrawOrder("swiss", groups)).toEqual([
    [0, 0],
    [0, 1],
    [1, 0],
    [1, 1],
    [2, 0],
  ]);
});
