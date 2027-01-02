// 各种赛制都从建赛一路打到出名次，全程只发命令：赛程怎么推进由服务决定，用例只决定谁赢。
import { afterEach, describe, expect, test } from "bun:test";
import type {
  CEETournamentMatchDraft,
  CEETournamentMatchRules,
  CEETournamentNode,
  CEETournamentRuleOverrides,
} from "../src/shared/CEETournament";
import {
  CEETournamentArena,
  MISS,
  openCup,
  openMatch,
  QUICK,
  withScoring,
  type ArenaClient,
  type ArenaCup,
} from "./support/CEETournamentArena";
import { nodeContest } from "./support/CEETournamentRecords";
import { ranksOf, seedsOf, stageOf } from "./support/CEETournamentSimulator";

let arena: CEETournamentArena;
let nextAnswer = 300;
afterEach(() => {
  arena.finish();
});
const setup = () => (arena = new CEETournamentArena());

/** 打固定几题，分高的胜；`count` 题足够把 `count + 1` 方全部分出先后。 */
const questions = (count: number): CEETournamentRuleOverrides => ({
  scoring: { ...SCORING, win: { mode: "questions", count } },
});
const SCORING: CEETournamentMatchRules["scoring"] = {
  franchisePoints: 1,
  exactPoints: 3,
  win: { mode: "matchPoint", target: 3, clinch: true },
  overtime: { mode: "race", target: 1 },
  bans: null,
};
/** 猜中一题就到赛点，再猜中一题赢下一局。 */
const quick = withScoring({ ...SCORING, ...QUICK });

const playerOf = (cup: ArenaCup, entrantId: string): ArenaClient =>
  cup.teams[cup.entrantIds.indexOf(entrantId)]![0]!;

/** 开一题：`solvers` 猜中，其余还在答题的人都猜错。 */
async function playQuestion(cup: ArenaCup, solvers: readonly string[]): Promise<void> {
  const answer = ++nextAnswer;
  arena.answers = [answer];
  await cup.owner.start();
  const playing = cup.owner.match!.entrants.filter((entrant) => entrant.status === "playing");
  for (const { id } of playing)
    await playerOf(cup, id).guess(...(solvers.includes(id) ? [answer] : MISS));
}
/** 把眼前这一场打到出赛果，名次照 `order`；局间照常开下一局。 */
async function playMatch(cup: ArenaCup, order: readonly string[]): Promise<void> {
  while (!cup.owner.match!.result) {
    const { betweenGames, game, questions: played } = cup.owner.match!.board;
    if (betweenGames) await cup.owner.rule({ kind: "nextGame", game: game + 1 });
    await playQuestion(
      cup,
      order.slice(0, Math.max(1, order.length - 1 - (betweenGames ? 0 : played)))
    );
  }
}
const readyNodes = (cup: ArenaCup): CEETournamentNode[] =>
  cup.owner.tournament!.stages.flatMap((stage) =>
    stage.nodes.filter(({ status }) => status === "ready")
  );
/** 哪场可以打就安排哪场，直到没有就绪的场次；返回依次打了哪些。 */
async function playAll(
  cup: ArenaCup,
  orderOf: (entrantIds: string[], node: CEETournamentNode) => string[] = favourites(cup)
): Promise<string[]> {
  const played: string[] = [];
  for (let node = readyNodes(cup)[0]; node; node = readyNodes(cup)[0]) {
    await openMatch(cup, { contest: nodeContest(node.id) });
    await playMatch(
      cup,
      orderOf(
        node.slots.map((slot) => slot.entrantId!),
        node
      )
    );
    played.push(node.id);
  }
  return played;
}
/** 建队次序靠前的赢。 */
const favourites = (cup: ArenaCup) => (entrantIds: string[]) =>
  [...entrantIds].sort((a, b) => cup.entrantIds.indexOf(a) - cup.entrantIds.indexOf(b));
/** 各张榜：每一行是第几个建的参赛方，以及它的名次区间。 */
const boardsOf = (cup: ArenaCup) =>
  cup.owner.tournament!.boards.map(({ rows }) =>
    rows.map((row) => {
      if (!row.settled) throw new Error("名次还没定下来");
      return [cup.entrantIds.indexOf(row.entrantId) + 1, row.from, row.to];
    })
  );

describe("赛事全程：淘汰赛", () => {
  test("双败：败者组冠军赢下首场总决赛，加打一场定冠军", async () => {
    setup();
    const cup = await openCup(arena, {
      teams: 4,
      rules: quick,
      stages: (ids) => [
        stageOf("a", "double", [seedsOf(ids)], { bestOf: 1, finalBestOf: 1, resetFinal: true }),
      ],
    });
    let finals = 0;
    const played = await playAll(cup, (entrantIds, { lane }) => {
      const order = favourites(cup)(entrantIds);
      return lane === "final" && ++finals === 1 ? order.reverse() : order;
    });
    expect([played.length, finals]).toEqual([7, 2]);
    expect(boardsOf(cup)).toEqual([
      [
        [1, 1, 1],
        [2, 2, 2],
        [3, 3, 3],
        [4, 4, 4],
      ],
    ]);
    expect(cup.owner.tournament!.phase).toBe("finished");
  });

  test("三局两胜：每局小分清零，局间不能直接开题，赛果记下每局比分", async () => {
    setup();
    const cup = await openCup(arena, { rules: quick });
    await openMatch(cup, { draft: { bestOf: 3 } });
    const { owner } = cup;
    const [first, second] = cup.entrantIds as [string, string];
    await playQuestion(cup, [first]);
    await playQuestion(cup, [first]);
    const winsOf = () => owner.match!.board.rows.map((row) => row.wins);
    const live = () => owner.tournament!.matches[0]!.live;
    expect(owner.match!.board.betweenGames).toBe(true);
    // 赛事页上的局号和比分板用同一个：没开下一局，就还是打完的这一局。
    expect(live()).toMatchObject({ game: 1, betweenGames: true, question: 2 });
    expect(winsOf()).toEqual([1, 0]);
    expect(owner.match!.startBlock).toContain("下一局");
    expect(await owner.startCode()).toBe("INVALID_PHASE");
    await owner.rule({ kind: "nextGame", game: 2 });
    expect(await owner.ruleCode({ kind: "nextGame", game: 2 })).not.toBeNull();
    expect(owner.match!.board.game).toBe(2);
    // 新的一局还没开题：不能还挂着上一局的题号。
    expect(live()).toMatchObject({ game: 2, betweenGames: false, question: null });
    expect([owner.scores(), winsOf()]).toEqual([
      [0, 0],
      [1, 0],
    ]);
    await playQuestion(cup, [second]);
    expect(live()).toMatchObject({ game: 2, question: 3 });
    await playQuestion(cup, [second]);
    await playMatch(cup, [first, second]);
    expect(owner.match!.result).toEqual({
      ranking: [[first], [second]],
      reason: "played",
      completed: true,
      endedAt: expect.any(Number),
      wins: [2, 1],
      games: [
        { scores: [6, 0], extra: null },
        { scores: [0, 6], extra: null },
        { scores: [6, 0], extra: null },
      ],
      note: null,
    });
    expect(owner.tournament!.boards[0]!.rows[0]).toMatchObject({ gameWins: 2, gameLosses: 1 });
  });
});

test("开局带分：带分的一方每一局都从那个分起", async () => {
  setup();
  const cup = await openCup(arena, {
    rules: quick,
    stages: ([first, second]) => [
      stageOf(
        "a",
        "single",
        [{ ...seedsOf([first!]), headStart: SCORING.exactPoints }, seedsOf([second!])],
        { bestOf: 3, finalBestOf: 3 }
      ),
    ],
  });
  await openMatch(cup);
  const [first, second] = cup.entrantIds as [string, string];
  const { owner } = cup;
  const winsOf = () => owner.match!.board.rows.map(({ wins }) => wins);
  expect([owner.scores(), playerOf(cup, second).scores()]).toEqual([
    [3, 0],
    [3, 0],
  ]);
  // 带的分已经到赛点，再猜中一题就拿下这一局；对手照常要两题。
  await playQuestion(cup, [first]);
  expect(winsOf()).toEqual([1, 0]);
  await owner.rule({ kind: "nextGame", game: 2 });
  expect(owner.scores()).toEqual([3, 0]);
  await playQuestion(cup, [second]);
  expect(winsOf()).toEqual([1, 0]);
  await playQuestion(cup, [second]);
  expect(winsOf()).toEqual([1, 1]);
});

describe("赛事全程：多阶段", () => {
  test("抽好的两个小组同时打循环，各取第一名会师决赛", async () => {
    setup();
    const cup = await openCup(arena, {
      teams: 6,
      rules: quick,
      stages: (ids) => [
        stageOf("draw", "split", [seedsOf(ids)], { groups: 2 }, { pairing: "draw" }),
        stageOf("a", "league", [ranksOf("draw", 1, 2, 3)]),
        stageOf("b", "league", [ranksOf("draw", 4, 5, 6)]),
        stageOf("final", "single", [ranksOf("a", 1), ranksOf("b", 1)], { finalBestOf: 1 }),
      ],
    });
    const { owner } = cup;
    expect(owner.tournament!.stages.map(({ layer }) => layer)).toEqual([0, 1, 1, 2]);
    expect(readyNodes(cup)).toEqual([]);
    expect(owner.tournament!.stages[0]!.groups).toEqual([]);
    await owner.send("cee.tournament.drawNow", {
      tournamentId: cup.id,
      stageId: "draw",
      round: owner.tournament!.stages[0]!.drawable[0]!,
    });
    const [draw, a, b] = owner.tournament!.stages;
    expect(draw!.groups).toEqual(
      [a!, b!].map(({ seats }) => seats.map(({ entrantId }) => entrantId!))
    );
    const played = await playAll(cup);
    expect(played).toHaveLength(7);
    const [rows] = boardsOf(cup) as [number[][]];
    // 一号种子不管分在哪组都会赢到底；决赛负者第二，小组里没出线的并列在后。
    expect(rows[0]).toEqual([1, 1, 1]);
    expect(rows[1]!.slice(1)).toEqual([2, 2]);
    expect(rows).toHaveLength(6);
  });

  test("瑞士轮两胜晋级、两负淘汰，晋级者打决赛", async () => {
    setup();
    const cup = await openCup(arena, {
      teams: 4,
      rules: quick,
      stages: (ids) => [
        stageOf("a", "swiss", [seedsOf(ids)], { wins: 2, losses: 2, bestOf: 1, deciderBestOf: 1 }),
        stageOf("b", "single", [ranksOf("a", 1, 2)], { finalBestOf: 1 }),
      ],
    });
    const played = await playAll(cup);
    expect(played.at(-1)).toBe("b-u1-0");
    const { table } = cup.owner.tournament!.stages[0]!;
    expect(table.map(({ wins, losses, outcome }) => [wins, losses, outcome])).toEqual([
      [2, 0, "advanced"],
      [2, 1, "advanced"],
      [1, 2, "eliminated"],
      [0, 2, "eliminated"],
    ]);
    expect(boardsOf(cup)[0]!.slice(0, 2)).toEqual([
      [1, 1, 1],
      [2, 2, 2],
    ]);
  });

  test("个人混战海选取前两名，再打一对一决赛：两个阶段各用各的规则", async () => {
    setup();
    const cup = await openCup(arena, {
      teams: 4,
      unit: "solo",
      rules: quick,
      stages: (ids) => [
        stageOf(
          "a",
          "single",
          [seedsOf(ids)],
          { size: 4, keep: 2, until: 2 },
          { unit: "solo", rules: questions(3) }
        ),
        stageOf("b", "single", [ranksOf("a", 1, 2)], { finalBestOf: 1 }, { unit: "solo" }),
      ],
    });
    const { owner } = cup;
    const [node] = readyNodes(cup);
    await openMatch(cup, { contest: nodeContest(node!.id) });
    expect(owner.match!.rules.scoring.win).toEqual({ mode: "questions", count: 3 });
    expect(owner.match!.board.cuts).toEqual([2]);
    await playMatch(cup, cup.entrantIds);
    expect(owner.match!.result!.ranking).toEqual(cup.entrantIds.map((id) => [id]));
    const [final] = readyNodes(cup);
    expect(final!.slots.map((slot) => slot.entrantId)).toEqual(cup.entrantIds.slice(0, 2));
    await openMatch(cup, { contest: nodeContest(final!.id) });
    expect(owner.match!.rules.scoring.win).toEqual({
      mode: "matchPoint",
      target: 3,
      clinch: true,
    });
    await playMatch(cup, [...cup.entrantIds.slice(0, 2)].reverse());
    expect(boardsOf(cup)[0]!.map(([entrant]) => entrant)).toEqual([2, 1, 3, 4]);
  });

  test("加赛争的是第二名时，赛事页给的名次和比分板一致：没进加赛的头名仍排第一", async () => {
    setup();
    const cup = await openCup(arena, {
      teams: 4,
      unit: "solo",
      stages: (ids) => [
        stageOf(
          "a",
          "single",
          [seedsOf(ids)],
          { size: 4, keep: 2, until: 2 },
          { unit: "solo", rules: questions(2) }
        ),
      ],
    });
    const { owner, entrantIds } = cup;
    await openMatch(cup, { contest: nodeContest(readyNodes(cup)[0]!.id) });
    const [first, second, third] = entrantIds as [string, string, string];
    await playQuestion(cup, entrantIds);
    await playQuestion(cup, [first]);
    // 后三人同分，跨在前两名的线上，一题一题加赛。
    expect(owner.match!.board.phase).toBe("overtime");
    await playQuestion(cup, [second, third]);
    const { live } = owner.tournament!.matches[0]!;
    expect(live).toMatchObject({ scores: [6, 3, 3, 3], extra: [null, 1, 1, 0] });
    expect(live!.ranks).toEqual([1, 2, 2, 4]);
    expect(owner.match!.board.rows.map(({ rank }) => rank)).toEqual(live!.ranks);
  });

  test("混战瑞士轮：前几名各记一胜、后几名各记一负", async () => {
    setup();
    const cup = await openCup(arena, {
      teams: 4,
      unit: "solo",
      stages: (ids) => [
        stageOf(
          "a",
          "swiss",
          [seedsOf(ids)],
          { size: 4, up: 1, down: 2, wins: 1, losses: 1 },
          { unit: "solo", rules: questions(3) }
        ),
      ],
    });
    const [node] = readyNodes(cup);
    expect([node!.up, node!.down]).toEqual([1, 2]);
    await openMatch(cup, { contest: nodeContest(node!.id) });
    await playMatch(cup, cup.entrantIds);
    const { table } = cup.owner.tournament!.stages[0]!;
    expect(table.map(({ wins, losses }) => [wins, losses])).toEqual([
      [1, 0],
      [0, 0],
      [0, 1],
      [0, 1],
    ]);
  });
});

describe("赛事全程：同一个赛事里混着办", () => {
  test("组队赛与个人赛各打各的、各出冠军；表演赛挂在旁边，不计入任何名次", async () => {
    setup();
    const cup = await openCup(arena, { teams: 2, players: 1, rules: quick, locked: false });
    const { owner } = cup;
    const memberIds = cup.entrantIds.map((_, index) => cup.memberId(`选手${index + 1}之1`));
    const { id, revision, stages } = owner.tournament!;
    const [team] = stages;
    await owner.send("cee.tournament.stages", {
      tournamentId: id,
      revision,
      stages: [
        stageOf(team!.id, "single", team!.entries, { bestOf: 1, finalBestOf: 1 }),
        stageOf("solo", "single", [seedsOf(memberIds)], { finalBestOf: 1 }, { unit: "solo" }),
      ],
    });
    await owner.send("cee.tournament.lock", {
      tournamentId: id,
      revision: owner.tournament!.revision,
      locked: true,
    });
    // 表演赛：主办方自己也上场。
    const contest: CEETournamentMatchDraft["contest"] = {
      mode: "exhibition",
      stageId: "solo",
      sides: [
        { name: "主办方", memberIds: [cup.memberId("主办方")] },
        { name: "选手队", memberIds },
      ],
    };
    const exhibitionId = await openMatch(cup, {
      contest,
      draft: { title: "开幕表演赛", bestOf: 1 },
      clients: [cup.owner, ...cup.teams.flat()],
    });
    expect(owner.match).toMatchObject({ exhibition: true, duties: ["player"] });
    expect(owner.tournament!.matches[0]).toMatchObject({
      nodeId: null,
      exhibition: { stageId: "solo", sides: [{ name: "主办方" }, { name: "选手队" }] },
    });
    await owner.send("cee.tournament.matchAward", {
      tournamentId: id,
      matchId: exhibitionId,
      ranking: owner.match!.entrants.map((entrant) => [entrant.id]),
      note: "表演赛打到这里",
    });
    expect(owner.tournament!.boards.flatMap(({ rows }) => rows).every((row) => !row.settled)).toBe(
      true
    );

    const soloOf = (memberId: string) => cup.teams[memberIds.indexOf(memberId)]![0]!;
    for (const winner of [0, 1]) {
      const [node] = readyNodes(cup);
      await openMatch(cup, { contest: nodeContest(node!.id) });
      const ids = node!.slots.map((slot) => slot.entrantId!);
      const solo = memberIds.includes(ids[0]!);
      while (!owner.match!.result) {
        const answer = ++nextAnswer;
        arena.answers = [answer];
        await owner.start();
        for (const [index, entrantId] of (solo ? memberIds : cup.entrantIds).entries()) {
          const client = solo ? soloOf(entrantId) : playerOf(cup, entrantId);
          await client.guess(...(index === winner ? [answer] : MISS));
        }
      }
    }
    const champions = owner.tournament!.boards.map(({ unit, rows }) => [unit, rows[0]!.entrantId]);
    expect(champions).toEqual([
      ["team", cup.entrantIds[0]!],
      ["solo", memberIds[1]!],
    ]);
    const rows = owner.tournament!.boards.flatMap((board) => board.rows);
    expect(rows.map(({ wins, losses }) => wins + losses)).toEqual([1, 1, 1, 1]);
  });

  test("题目人气按段继承，单场可以显式清空阶段的两侧边界", async () => {
    setup();
    const stage = { min: 5, max: null };
    const cleared = { min: null, max: null };
    const cup = await openCup(arena, {
      teams: 4,
      rules: (rules) => ({ ...rules, answerPopularity: { min: null, max: 2 } }),
      stages: (ids) => [
        stageOf(
          "a",
          "single",
          [seedsOf(ids)],
          { bestOf: 1, finalBestOf: 1 },
          {
            rules: { answerPopularity: stage },
          }
        ),
      ],
    });
    const [first, second] = readyNodes(cup);
    await openMatch(cup, { contest: nodeContest(first!.id) });
    expect(cup.owner.match!.rules.answerPopularity).toEqual(stage);
    await openMatch(cup, {
      contest: nodeContest(second!.id),
      draft: { rules: { answerPopularity: cleared } },
    });
    expect(cup.owner.match!.rules.answerPopularity).toEqual(cleared);
    expect(cup.owner.tournament!.matches[1]!.overrides.answerPopularity).toEqual(cleared);
  });

  test("规则按赛事、阶段、单场一层层覆盖；单场改过哪些会列出来，开打后就定死", async () => {
    setup();
    const cup = await openCup(arena, {
      teams: 4,
      rules: quick,
      stages: (ids) => [
        stageOf(
          "a",
          "single",
          [seedsOf(ids)],
          { bestOf: 1, finalBestOf: 1 },
          { rules: { clues: ["gender"] } }
        ),
      ],
    });
    const { owner } = cup;
    const [first, second] = readyNodes(cup);
    const { rules } = owner.tournament!;
    await openMatch(cup, {
      contest: nodeContest(first!.id),
      draft: { rules: { flow: { ...rules.flow, spectate: "settled" } }, bestOf: 3 },
    });
    expect(owner.match!.rules).toMatchObject({
      scoring: rules.scoring,
      clues: ["gender"],
      flow: { spectate: "settled" },
    });
    expect(owner.tournament!.matches[0]).toMatchObject({
      bestOf: 3,
      overrides: { flow: { ...rules.flow, spectate: "settled" }, bestOf: 3 },
    });
    await playQuestion(cup, []);

    const target = { tournamentId: cup.id };
    const changed = { ...rules, settings: { ...rules.settings, maxAttempts: 9 } };
    await owner.send("cee.tournament.rules", {
      ...target,
      revision: owner.tournament!.revision,
      rules: changed,
    });
    // 开打过的照开打时的规则打完，还没开打的跟着新规则走。
    expect(owner.match!.rules.settings.maxAttempts).toBe(3);
    await openMatch(cup, { contest: nodeContest(second!.id) });
    expect(owner.match!.rules.settings.maxAttempts).toBe(9);
    expect(owner.tournament!.matches[1]!.overrides).toEqual({});
  });

  test("组队赛里一队几个人都能作答，次数全队共用；只有本场的人能上场", async () => {
    setup();
    const cup = await openCup(arena, { teams: 3, players: 2, rules: quick });
    const [node] = readyNodes(cup);
    const seated = node!.slots.map((slot) => cup.entrantIds.indexOf(slot.entrantId!));
    const out = [0, 1, 2].find((team) => !seated.includes(team))!;
    const [one, two] = cup.teams[seated[0]!]!;
    const memberIds = seated.flatMap((team) =>
      [1, 2].map((player) => cup.memberId(`选手${team + 1}之${player}`))
    );
    await openMatch(cup, { contest: nodeContest(node!.id, memberIds.slice(0, 3)) });
    arena.answers = [101];
    await cup.owner.start();
    await one!.guess(901);
    await two!.guess(902);
    expect(one!.match!.entrants[0]!.attempts).toBe(2);
    // 队友猜过的不能再猜一遍。
    expect(await two!.guessCode(901)).toBe("CHARACTER_REPEATED");
    const benched = cup.teams[seated[1]!]![1]!;
    for (const client of [benched, cup.teams[out]![0]!]) {
      expect(client.match!.seatId).toBeNull();
      expect(await client.guessCode(101)).toBe("FORBIDDEN");
    }
  });
});
