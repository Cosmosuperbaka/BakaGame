import { describe, expect, it } from "vitest";
import {
  lobbyScene,
  tournamentScene,
  type TournamentMoment,
} from "@/stories/fixtures/CEETournament";
import { tournamentEntrants } from "./Entrants";
import {
  awardText,
  cutAfter,
  duelGame,
  matchup,
  matchupLabel,
  nodeMatchup,
  playingMatchup,
} from "./Matchup";

const NOW = Date.now();
function read(moment: TournamentMoment) {
  const { view } = tournamentScene(moment, undefined, NOW);
  const entrants = tournamentEntrants(view);
  const nodeAt = (id: string) => {
    const stage = view.stages.find(({ nodes }) => nodes.some((node) => node.id === id))!;
    const node = stage.nodes.find((entry) => entry.id === id)!;
    const match = view.matches.find((entry) => entry.id === node.matchId);
    return nodeMatchup(node, match, stage, view.stages, entrants, NOW);
  };
  return { view, entrants, nodeAt };
}

describe("一场对局的比分", () => {
  const { view, entrants, nodeAt } = read("playoffs");

  it("多局制正在打的大数是这一局的得分，赢下几局另给；打完了大数才是局数", () => {
    const live = view.matches.find((match) => match.live && match.bestOf > 1)!;
    const shown = matchup(live, entrants, NOW);
    expect(shown.rows.map(({ score }) => score)).toEqual(live.live!.scores);
    expect(shown.rows.map(({ wins }) => wins)).toEqual(live.live!.wins);
    const over = view.matches.find((match) => match.result && match.bestOf > 1)!;
    const { rows } = matchup(over, entrants, NOW);
    expect(rows.map(({ score }) => score)).toEqual(over.result!.wins);
    expect(rows.map(({ wins }) => wins)).toEqual([null, null]);
    expect(shown.game).toBe(live.live!.game);
    expect(shown.caption).toBe(`第 ${live.live!.game} 局 · 第 ${live.live!.question} 题`);
    expect(shown.rows.every(({ won }) => won === null)).toBe(true);
  });

  it("一局打完、下一局还没开时，仍说打完的这一局", () => {
    const live = view.matches.find((match) => match.live && match.bestOf > 1)!;
    const between = { ...live, live: { ...live.live!, game: 1, wins: [1, 0], betweenGames: true } };
    expect(matchup(between, entrants, NOW)).toMatchObject({ game: 1, caption: "第 1 局结束" });
  });

  it("新的一局还没开题时只写第几局，不挂上一局的题号", () => {
    const live = view.matches.find((match) => match.live && match.bestOf > 1)!;
    const fresh = { ...live, live: { ...live.live!, game: 2, question: null } };
    expect(matchup(fresh, entrants, NOW).caption).toBe("第 2 局");
  });

  it("一对一打进加时后，大数是总分，加时里的得分另记；进度写明在打加时", () => {
    const live = view.matches.find((match) => match.live && match.bestOf > 1)!;
    const extended = {
      ...live,
      live: { ...live.live!, game: 2, question: 9, scores: [6, 4], extra: [1, 3] },
    };
    expect(matchup(extended, entrants, NOW)).toMatchObject({
      caption: "第 2 局加时 · 第 9 题",
      // 比分下面已经写着第几局与加时，单写到了第几题。
      step: "第 9 题",
      rows: [
        { score: 7, overtime: 1, extra: null },
        { score: 7, overtime: 3, extra: null },
      ],
    });
    expect(matchup({ ...extended, bestOf: 1 }, entrants, NOW).caption).toBe("加时 · 第 9 题");
  });

  it("加时决出的一局定胜负写明是加时；裁定前打进过加时的，留下总分与加时比分", () => {
    const over = view.matches.find((match) => match.result && match.entrantIds.length === 2)!;
    const games = [{ ...over.result!.games[0]!, scores: [6, 4], extra: [2, 4] }];
    const done = { ...over, bestOf: 1 as const, result: { ...over.result!, games } };
    const shown = matchup(done, entrants, NOW);
    expect(shown.caption).toMatch(/^加时 · /);
    expect(shown.rows).toMatchObject([
      { score: 8, overtime: 2 },
      { score: 8, overtime: 4 },
    ]);
    const awarded = matchup(
      { ...done, result: { ...done.result, reason: "awarded" as const } },
      entrants,
      NOW
    );
    expect(awarded.rows).toMatchObject([
      { score: null, overtime: 2, before: 8 },
      { score: null, overtime: 4, before: 8 },
    ]);
  });

  it("打完的标出胜者；一对一两行不换位置", () => {
    const done = nodeAt("p-u1-0");
    const node = view.stages.find(({ id }) => id === "p")!.nodes[0]!;
    expect(done.status).toBe("done");
    expect(done.rows.map(({ entrantId }) => entrantId)).toEqual(
      node.slots.map(({ entrantId }) => entrantId)
    );
    expect(done.rows.filter(({ won }) => won)).toHaveLength(1);
    expect(done.cut).toBeNull();
  });

  it("还没定下是谁时写他从哪来", () => {
    const pending = nodeAt("p-l4-0");
    expect(pending.status).toBe("pending");
    expect(pending.rows.map(({ name }) => name)).toEqual(["败者组第 3 轮胜者", "胜者组决赛败者"]);
    expect(nodeAt("p-l3-0").status).toBe("ready");
  });

  it("预排写开打时间并保留席位来源，过点仍需等对阵确定", () => {
    const stage = view.stages.find(({ id }) => id === "p")!;
    const node = stage.nodes.find(({ id }) => id === "p-l4-0")!;
    const startAt = new Date(2026, 11, 24, 11).getTime();
    const plan = {
      id: "plan",
      title: "下半区",
      startAt,
      endAt: startAt + 3_600_000,
      draft: null,
      crew: null,
    };
    const shown = (now: number) =>
      nodeMatchup({ ...node, plan }, undefined, stage, view.stages, entrants, now);
    expect(shown(startAt - 60_000)).toMatchObject({
      status: "pending",
      caption: "预定 11:00 · 对阵待定",
      rows: nodeAt(node.id).rows,
    });
    expect(shown(startAt + 60_000).caption).toBe("原定 11:00 · 对阵待定");
    const drawn = { ...node, plan, status: "undrawn" as const };
    const caption = (pairing: "draw" | "manual") =>
      nodeMatchup(drawn, undefined, { ...stage, pairing }, view.stages, entrants, startAt).caption;
    expect(caption("draw")).toBe("预定 11:00 · 等待抽签");
    expect(caption("manual")).toBe("预定 11:00 · 等主办方排对阵");
  });

  it("过了预定的时间还没开的写明原定几点", () => {
    const waiting = view.matches.find(({ status }) => status === "waiting")!;
    const startAt = new Date(2026, 11, 24, 11, 0).getTime();
    const caption = (now: number) => matchup({ ...waiting, startAt }, entrants, now).caption;
    expect(caption(startAt - 60_000)).toBe("今天 11:00");
    expect(caption(startAt)).toBe("今天 11:00");
    expect(caption(startAt + 60_000)).toBe("原定 11:00，还没开始");
  });

  it("表演赛的各方用临时的名字", () => {
    const show = view.matches.find(({ exhibition }) => exhibition)!;
    expect(matchup(show, entrants, NOW).rows.map(({ name }) => name)).toEqual(["裁判席", "解说席"]);
  });
});

describe("裁定的赛果", () => {
  const { view, entrants } = read("finished");
  const award = (match: (typeof view.matches)[number], ranking = match.result!.ranking) => ({
    ...match,
    result: { ...match.result!, ranking, reason: "awarded" as const },
  });
  const duel = view.matches.find(
    ({ bestOf, entrantIds, exhibition }) => bestOf > 1 && entrantIds.length === 2 && !exhibition
  )!;

  it("一对一不写比分，写判谁胜谁负；打到几比几另外给", () => {
    const [left, right] = duel.entrantIds;
    // 判给比分落后的那一边，最容易让人看错。
    const loser = duel.result!.ranking[1]![0]!;
    const other = loser === left ? right! : left!;
    const { rows, awarded } = matchup(award(duel, [[loser], [other]]), entrants, NOW);
    expect(awarded).toBe(true);
    expect(rows.map(({ score }) => score)).toEqual([null, null]);
    expect(rows.find(({ entrantId }) => entrantId === loser)?.verdict).toBe("胜");
    expect(rows.find(({ entrantId }) => entrantId === other)?.verdict).toBe("负");
    expect(rows.map(({ before }) => before)).toEqual(duel.result!.wins);
    const name = entrants.get(loser)!.name;
    expect(awardText({ rows }, "对手退赛")).toBe(`判「${name}」胜：对手退赛`);
  });

  it("一局都没打就裁定的没有比分可说；正常打完的不写胜负", () => {
    const unplayed = award({ ...duel, result: { ...duel.result!, games: [], wins: [0, 0] } });
    expect(matchup(unplayed, entrants, NOW).rows.map(({ before }) => before)).toEqual([null, null]);
    expect(matchup(duel, entrants, NOW).rows.map(({ verdict }) => verdict)).toEqual([null, null]);
  });

  it("混战按裁定的名次排，前几名算胜；只论名次的不写胜负", () => {
    const brawl = view.matches.find(({ entrantIds }) => entrantIds.length > 2)!;
    const ids = brawl.entrantIds;
    const { rows } = matchup(
      award(
        brawl,
        ids.map((id) => [id])
      ),
      entrants,
      NOW,
      2
    );
    expect(rows.map(({ entrantId }) => entrantId)).toEqual(ids);
    expect(rows.slice(0, 3).map(({ verdict }) => verdict)).toEqual(["胜", "胜", "负"]);
    const ranked = matchup(award(brawl), entrants, NOW, 0).rows;
    expect(ranked.every(({ verdict, won }) => verdict === null && won === null)).toBe(true);
    expect(awardText({ rows }, null)).toBe("按裁定的名次结束，由主办方裁定");
  });
});

describe("混战", () => {
  it("打完按名次排，画出前几名算胜的线", () => {
    const { rows, cut } = read("brawls").nodeAt("x-u1-0");
    const ranks = rows.map(({ rank }) => rank!);
    expect(ranks).toEqual([...ranks].sort((left, right) => left - right));
    expect(cut).toBe(2);
    expect(rows.map(({ won }) => won)).toEqual([true, true, false, false]);
  });
});

describe("混战的名次线", () => {
  it("并列跨过线的画到整组之后；都还没分出先后就不画", () => {
    expect(cutAfter([1, 2, 3, 4], 2)).toBe(2);
    expect(cutAfter([2, 1, 4, 2], 2)).toBe(3);
    expect(cutAfter([1, 1, 1, 1], 2)).toBe(4);
  });

  it("正在打的卡片也照名次画线", () => {
    const { view, entrants } = read("brawls");
    const source = view.matches.find(({ entrantIds }) => entrantIds.length === 4)!;
    const live = {
      ranks: [1, 2, 2, 4],
      scores: [6, 3, 3, 3],
      extra: [null, 1, 1, 0],
      wins: [0, 0, 0, 0],
      question: 3,
      game: 1,
      betweenGames: false,
    };
    const shown = matchup({ ...source, status: "live", result: null, live }, entrants, NOW, 2);
    expect(shown.rows.map(({ entrantId }) => entrantId)).toEqual(source.entrantIds);
    expect(shown.cut).toBe(3);
  });
});

describe("读屏念的一句", () => {
  const { view, entrants, nodeAt } = read("playoffs");

  it("比分、赢下几局、打到哪和另有规定都念到", () => {
    const live = view.matches.find((match) => match.live && match.bestOf > 1)!;
    const shown = matchup(live, entrants, NOW);
    const [left] = shown.rows;
    const label = matchupLabel("决赛", { ...shown, special: true });
    expect(label).toContain(`决赛：${left!.name} ${left!.score} 已赢 ${left!.wins} 局`);
    expect(label.endsWith(`${shown.caption}，另有规定`)).toBe(true);
  });

  it("打完的念出谁赢了；打到加时的补一句加时几分", () => {
    const done = nodeAt("p-u1-0");
    const winner = done.rows.find(({ won }) => won)!;
    expect(matchupLabel("首轮", done)).toContain(`${winner.name} ${winner.score} 获胜`);
    const rows = done.rows.map((row) => ({ ...row, score: 9, overtime: row.won ? 4 : 1 }));
    expect(matchupLabel("首轮", { ...done, rows })).toContain(`${winner.name} 9 加时 4 获胜`);
  });
});

describe("大厅卡片上正在打的那一场", () => {
  const playing = lobbyScene().lobby.tournaments.find((entry) => entry.playing)!.playing!;

  it("和赛事页里同一场的写法一样", () => {
    const { view, entrants } = read("playoffs");
    const match = view.matches.find(({ live }) => live)!;
    const { rows, bestOf, game, step } = matchup(match, entrants, NOW);
    const names = rows.map(({ name }) => name);
    expect(playingMatchup({ ...playing, ...match.live!, bestOf: match.bestOf, names })).toEqual({
      bestOf,
      game,
      step,
      // 大厅没有名单可查，编号只用来分清各方。
      rows: rows.map((row, index) => ({ ...row, entrantId: String(index) })),
    });
  });

  it("一局定胜负的不写第几局、不画圆点；混战按此刻的名次排", () => {
    const brawl = {
      ...playing,
      bestOf: 1 as const,
      names: ["甲", "乙", "丙"],
      // 乙分最高，没进加赛；甲与丙加赛争第二，甲领先。
      scores: [3, 6, 3],
      extra: [1, null, 0],
      ranks: [2, 1, 3],
      wins: [0, 0, 0],
      question: 4,
      game: 1,
      betweenGames: false,
    };
    expect(playingMatchup(brawl)).toMatchObject({
      game: null,
      step: "加赛 · 第 4 题",
      rows: [
        { name: "乙", score: 6, extra: null, wins: null },
        { name: "甲", score: 3, extra: 1 },
        { name: "丙", score: 3, extra: 0 },
      ],
    });
  });

  it("一对一打进加时的，大数是总分，加时里的得分另记", () => {
    const duel = { ...playing, bestOf: 1 as const, names: ["甲", "乙"], ranks: [2, 1] };
    const extended = { ...duel, scores: [3, 6], extra: [0, 2], question: 8, betweenGames: false };
    expect(playingMatchup(extended)).toMatchObject({
      step: "第 8 题",
      rows: [
        { name: "甲", score: 3, overtime: 0, extra: null },
        { name: "乙", score: 8, overtime: 2, extra: null },
      ],
    });
    expect(playingMatchup({ ...extended, betweenGames: true, game: 2 }).step).toBe("第 2 局结束");
  });
});

it("一局的总分是常规时间加上加时；赢家只看加时，总分低的也可能赢", () => {
  expect(duelGame({ scores: [4, 6], extra: [3, 2] })).toEqual({ totals: [7, 8], winner: 0 });
  expect(duelGame({ scores: [4, 6], extra: null })).toEqual({ totals: [4, 6], winner: 1 });
  expect(duelGame({ scores: [5, 5], extra: null })).toEqual({ totals: [5, 5], winner: null });
});

describe("未开打的非树形阶段席位来源", () => {
  const { nodeAt } = read("unplaced");

  it("单场阶段按席位映射出上游阶段与名次", () => {
    expect(nodeAt("w-f1-0").rows.map(({ name }) => name)).toEqual([
      "第一阶段第 1 名",
      "第一阶段第 2 名",
      "第一阶段第 3 名",
    ]);
    expect(nodeAt("f-f1-0").rows.map(({ name }) => name)).toEqual([
      "第二阶段·胜者组第 1 名",
      "第三阶段·1-1 第 1 名",
      "第三阶段·1-1 第 2 名",
    ]);
  });

  it("多场手动排对阵的首轮显示待排席位", () => {
    expect(nodeAt("l-u1-0").rows.map(({ name }) => name)).toEqual(["待排席位", "待排席位"]);
  });

  it("多场后续轮次与抽签首轮给出对应占位说明", () => {
    const { view, entrants } = read("unplaced");
    const manual = view.stages.find(({ id }) => id === "l")!;
    const base = manual.nodes[0]!;
    const round2 = nodeMatchup(
      { ...base, round: 2 },
      undefined,
      manual,
      view.stages,
      entrants,
      NOW
    );
    expect(round2.rows.map(({ name }) => name)).toEqual(["上一轮晋级", "上一轮晋级"]);
    const lower = nodeMatchup(
      { ...base, lane: "lower", round: 1 },
      undefined,
      manual,
      view.stages,
      entrants,
      NOW
    );
    expect(lower.rows.map(({ name }) => name)).toEqual(["胜者组落败方", "胜者组落败方"]);
    const finalNode = nodeMatchup(
      { ...base, lane: "final", round: 1 },
      undefined,
      manual,
      view.stages,
      entrants,
      NOW
    );
    expect(finalNode.rows.map(({ name }) => name)).toEqual(["前轮晋级", "前轮晋级"]);
    const drawStage = { ...manual, pairing: "draw" as const };
    const drawNode = nodeMatchup(base, undefined, drawStage, view.stages, entrants, NOW);
    expect(drawNode.rows.map(({ name }) => name)).toEqual(["待抽签", "待抽签"]);
  });
});
