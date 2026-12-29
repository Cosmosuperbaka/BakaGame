import { describe, expect, it } from "vitest";
import { tournamentScene, type TournamentMoment } from "@/stories/fixtures/CEETournament";
import { INVITE_PARAM } from "./Enroll";
import {
  drawTitle,
  entryText,
  headStartTexts,
  isTournamentPagePath,
  leaguePointsText,
  nodeTitle,
  placingTitle,
  ranksText,
  slotText,
  stageFacts,
  stageParts,
  tournamentInviteUrl,
  tournamentPath,
} from "./Labels";

const stagesOf = (moment: TournamentMoment) => tournamentScene(moment).view.stages;
const stageOf = (moment: TournamentMoment, id: string) =>
  stagesOf(moment).find((stage) => stage.id === id)!;

describe("名次的写法", () => {
  it("连着的写成区间，从第一名起的写前几名", () => {
    expect(ranksText([1])).toBe("第 1 名");
    expect(ranksText([2, 1, 3])).toBe("前 3 名");
    expect(ranksText([3, 4])).toBe("第 3–4 名");
    expect(ranksText([1, 3, 5, 6])).toBe("第 1、3、5–6 名");
  });
});

describe("阶段与场次的叫法", () => {
  it("一个阶段怎么比", () => {
    const factsOf = (moment: TournamentMoment, id: string) =>
      stageFacts({
        ...stageOf(moment, id),
        parting: stageParts(stageOf(moment, id), stagesOf(moment)),
      });
    expect(factsOf("playoffs", "p")).toEqual(["BO3", "决赛 BO5"]);
    expect(factsOf("major", "m")).toEqual(["3 胜晋级", "3 负淘汰", "BO1", "定去留 BO3"]);
    // 下一个阶段把人全收下的，打满胜场与负场都接着打，谈不上晋级与淘汰。
    expect(factsOf("playoffs", "a")[0]).toBe("打满 1 胜或 1 负");
    expect(factsOf("league", "a")[0]).toBe("单循环");
    expect(factsOf("drawn", "d")).toEqual(["分成 3 组", "抽签"]);
    expect(factsOf("brawls", "x")[0]).toBe("每场 4 方留 2 方");
    // 一对一循环赛只抽一次签位；混战循环赛每一轮都抽。
    const places = { ...stageOf("placesPlanned", "g"), parting: true };
    expect(stageFacts(places).at(-1)).toBe("抽签位");
    expect(drawTitle("g1", places)).toBe("签位抽签");
    const heats = { ...places, format: { ...places.format, size: 4 } } as typeof places;
    expect(stageFacts(heats).at(-1)).toBe("每轮抽签");
    expect(drawTitle("g2", heats)).toBe("第 2 轮抽签");
  });

  it("主办方自己排的写明是谁排；混战里会出现只有两方的场次，才写那一场打几局", () => {
    const factsOf = (id: string) => stageFacts({ ...stageOf("unplaced", id), parting: true });
    expect(factsOf("o")).toEqual(["每场 3 方留 1 方", "决出 3 强", "对阵由主办方排"]);
    // 五方分两场：一场三方、一场两方。
    expect(factsOf("t")).toEqual([
      "每场 3 方留 1 方",
      "只有两方时 BO3",
      "决出 2 强",
      "对阵由主办方排",
    ]);
    expect(factsOf("w")).toEqual(["每场 3 方留 1 方"]);
  });

  it("哪些来源开局先有分、先有几分", () => {
    const { entries } = stageOf("unplaced", "f");
    expect(headStartTexts(entries, stagesOf("unplaced"))).toEqual([
      "第二阶段·胜者组第 1 名每局开局先有 10 分",
    ]);
    const seeds = { kind: "seeds" as const, count: 2, entrantIds: [], headStart: 5 };
    expect(headStartTexts([seeds, { ...seeds, headStart: undefined }], [])).toEqual([
      "直接参赛的每局开局先有 5 分",
    ]);
  });

  it("不足四方的单败凑不出季军赛，开着也不写", () => {
    const final = { ...stageOf("major", "f"), parting: true };
    const seeds = (count: number) => [
      { kind: "seeds" as const, count, entrantIds: [], draw: false },
    ];
    expect(stageFacts({ ...final, entries: seeds(4) })).toContain("有季军赛");
    expect(stageFacts({ ...final, entries: seeds(3) })).not.toContain("有季军赛");
  });

  it("循环赛每场得几分写成一句话，和积分榜的积分接得上", () => {
    expect(leaguePointsText([3, 0])).toBe("胜 3 分，负 0 分");
    expect(leaguePointsText([5, 3, 2, 1, 0, 0])).toBe("前 4 名得 5、3、2、1 分，其余 0 分");
    expect(leaguePointsText([1, 0, 0])).toBe("第 1 名得 1 分，其余 0 分");
    expect(leaguePointsText([3, 2, 1])).toBe("前 3 名得 3、2、1 分");
    expect(leaguePointsText([0, 0, 0])).toBe("每一名都得 0 分");
    const league = { ...stageOf("league", "a"), parting: true };
    expect(stageFacts(league)).toContain("胜 3 分，负 0 分");
  });

  it("双败的各轮按胜者组、败者组写，同一轮有好几场才写第几场", () => {
    const stage = stageOf("playoffs", "p");
    const titleOf = (id: string) =>
      nodeTitle(
        stage.nodes.find((node) => node.id === id)!,
        stage
      );
    expect(titleOf("p-u1-1")).toBe("胜者组第 1 轮第 2 场");
    expect(titleOf("p-u3-0")).toBe("胜者组决赛");
    expect(titleOf("p-l4-0")).toBe("败者组决赛");
    expect(titleOf("p-f1-0")).toBe("总决赛");
  });

  it("单败的最后几轮有自己的名字", () => {
    const stage = stageOf("major", "f");
    expect(stage.nodes.map((node) => nodeTitle(node, stage))).toEqual([
      "四分之一决赛第 1 场",
      "四分之一决赛第 2 场",
      "四分之一决赛第 3 场",
      "四分之一决赛第 4 场",
      "半决赛第 1 场",
      "半决赛第 2 场",
      "决赛",
      "季军赛",
    ]);
  });

  it("混战的对阵打一轮排一轮，不提前叫半决赛；只有决赛那一场叫决赛", () => {
    const stage = stageOf("brawls", "x");
    const titles = new Set(stage.nodes.map((node) => nodeTitle(node, stage)));
    expect([...titles].some((title) => title.includes("半决赛"))).toBe(false);
    const solo = stageOf("finished", "s");
    expect(solo.nodes.map((node) => nodeTitle(node, solo)).at(-1)).toBe("决赛");
  });

  it("席位没定下时说明从哪来", () => {
    const stages = stagesOf("groups");
    const stage = stages.find(({ id }) => id === "p")!;
    expect(slotText(stage.nodes[0]!.slots[0]!.source, stage, stages)).toMatch(
      /^小组赛 [AB] 第 1 名$/
    );
    expect(slotText({ node: "p-u1-0", rank: 2 }, stage, stages)).toBe("胜者组第 1 轮第 1 场败者");
    expect(slotText(null, stage, stages)).toBe("待定");
    expect(entryText(stage.entries[0]!, stages)).toBe("小组赛 A 前 4 名");
    expect(entryText({ kind: "seeds", count: 8, entrantIds: [] }, stages)).toBe("直接参赛 8 方");
  });

  it("抽签的轮次", () => {
    expect(drawTitle("p1", stageOf("drawn", "d"))).toBe("分组抽签");
    expect(drawTitle("l2", stageOf("brawls", "x"))).toBe("败者组第 2 轮抽签");
    expect(drawTitle("r3", stageOf("major", "m"))).toBe("第 3 轮抽签");
    expect(drawTitle("g1", stageOf("league", "a"))).toBe("签位抽签");
    // 主办方自己排的同一轮不叫抽签。
    expect(placingTitle("u1", stageOf("unplaced", "o"))).toBe("第 1 轮对阵");
    expect(placingTitle("p1", stageOf("drawn", "d"))).toBe("分组");
    expect(placingTitle("g1", stageOf("league", "a"))).toBe("签位");
  });
});

it("邀请链接打开就是主页，并带上邀请码", () => {
  const url = new URL(tournamentInviteUrl("cup", "ABCD2345"));
  expect(url.pathname).toBe(tournamentPath("cup"));
  expect(url.searchParams.get(INVITE_PARAM)).toBe("ABCD2345");
});

it("isTournamentPagePath 匹配赛事主页与子页签，排除独立对局页与其他赛事", () => {
  expect(isTournamentPagePath("/cee/tournament/CUP1", "CUP1")).toBe(true);
  expect(isTournamentPagePath("/cee/tournament/CUP1/bracket", "CUP1")).toBe(true);
  expect(isTournamentPagePath("/cee/tournament/CUP1/manage/format", "CUP1")).toBe(true);
  expect(isTournamentPagePath("/cee/tournament/CUP1/match", "CUP1")).toBe(false);
  expect(isTournamentPagePath("/cee/tournament/CUP1/match/M1", "CUP1")).toBe(false);
  expect(isTournamentPagePath("/cee/tournament/CUP10", "CUP1")).toBe(false);
  expect(isTournamentPagePath("/cee/tournament", "CUP1")).toBe(false);
});
