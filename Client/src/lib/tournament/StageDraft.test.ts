import { describe, expect, it } from "vitest";
import type { CEETournamentStage } from "@bakagame/shared";
import {
  CEE_TOURNAMENT_FORMATS,
  CEE_TOURNAMENT_LIMITS as LIMITS,
  ceeTournamentStageSize,
  planCEETournament,
} from "@bakagame/shared/values";
import { freeSeats } from "./StageCards";
import {
  addStage,
  dropEntry,
  duplicateStage,
  fanOut,
  fromTemplate,
  idleGroups,
  linkProblem,
  linkStages,
  removeStage,
  replaceStage,
  seedsFromRanking,
  setUnit,
  shuffled,
  stageRemarks,
  unseeded,
  withEntries,
  withFormat,
  withHeat,
  type StageDraft,
} from "./StageDraft";
import { STAGE_TEMPLATES } from "./StageTemplates";

const template = (key: string, entrants: number) =>
  STAGE_TEMPLATES.find((entry) => entry.key === key)!.build(entrants, "team");
const find = (stages: StageDraft, id: string) => stages.find((stage) => stage.id === id)!;
const patch = (stages: StageDraft, id: string, change: Partial<CEETournamentStage>) =>
  replaceStage(stages, { ...find(stages, id), ...change });
const ranksOf = (stages: StageDraft, id: string) =>
  find(stages, id).entries.flatMap((entry) => (entry.kind === "ranks" ? [entry.ranks] : []));
const problems = (stages: StageDraft) =>
  planCEETournament(stages).problems.map(({ message }) => message);

describe("不拦着保存的提醒", () => {
  const remarks = (stages: StageDraft) =>
    stageRemarks(stages).map(({ stageId, message }) => [find(stages, stageId!).name, message]);

  it("更低的名次有去处、更高的没有时说出来；只是往下没人接的不说", () => {
    const stages = template("groups", 8);
    expect(remarks(stages)).toEqual([]);
    const last = stages.at(-1)!;
    const [first, ...rest] = last.entries;
    const only = (ranks: number[]) =>
      patch(stages, last.id, { entries: [{ ...first!, ranks } as typeof first & object, ...rest] });
    expect(remarks(only([2]))).toEqual([["小组赛 A", "第 1 名没有去处"]]);
    expect(remarks(only([1]))).toEqual([]);
    // 只是提醒，照样算能打下去的赛制。
    expect(problems(only([2, 3]))).toEqual([]);
    expect(remarks(only([4]))).toEqual([["小组赛 A", "前 3 名没有去处"]]);
  });

  it("同一名次送进两个阶段时说出来；分组写第几组，不当成名次", () => {
    const stages = template("groups", 8);
    const doubled = [...stages, { ...stages.at(-1)!, id: "other", name: "另一个淘汰赛" }];
    expect(remarks(doubled)).toEqual([
      ["小组赛 A", "前 2 名进了两个阶段"],
      ["小组赛 B", "前 2 名进了两个阶段"],
    ]);
    const [split, group] = stages;
    const again = { ...group!, id: "again", name: "加赛" };
    expect(remarks([...stages, again])).toEqual([[split!.name, "第 1 组进了两个阶段"]]);
    // 靠后的组有去处、靠前的没有，不当成漏接。
    expect(remarks(stages.filter(({ id }) => id !== group!.id))).toEqual([]);
  });

  it("直接参赛的名额还空着几个", () => {
    const [split, group] = template("groups", 8);
    expect([split, group].map((stage) => freeSeats(stage!))).toEqual([8, 0]);
  });
});

describe("赛制模板", () => {
  it("从最少几方到最多几方都能直接打", () => {
    for (const { key, least, most = 64, build } of STAGE_TEMPLATES)
      for (let entrants = least; entrants <= most; entrants += 1)
        expect(problems(build(entrants, "team")), `${key} ${entrants} 方`).toEqual([]);
  });

  it("小组赛按人数分组，各组前两名进淘汰赛", () => {
    const stages = template("groups", 14);
    expect(stages.map(({ name }) => name)).toEqual([
      "分组",
      "小组赛 A",
      "小组赛 B",
      "小组赛 C",
      "小组赛 D",
      "淘汰赛",
    ]);
    expect(stages.slice(1, 5).map(ceeTournamentStageSize)).toEqual([4, 4, 3, 3]);
    expect(ceeTournamentStageSize(stages.at(-1)!)).toBe(8);
  });
});

describe("加阶段", () => {
  it("接在后面的取看得出的晋级线，没有晋级线的取一半", () => {
    const major = template("swiss", 16).slice(0, 1);
    const next = addStage(major, { after: "s1" });
    expect(next.id).toBe("s2");
    expect(find(next.stages, "s2").entries).toEqual([
      { kind: "ranks", stageId: "s1", ranks: [1, 2, 3, 4, 5, 6, 7, 8] },
    ]);
    const league = addStage(template("league", 6), { after: "s1" });
    expect(ceeTournamentStageSize(find(league.stages, "s2"))).toBe(3);
  });

  it("前几名已经有去处时，接着给后面的名次", () => {
    const first = addStage(template("league", 8), { after: "s1" });
    const second = addStage(first.stages, { after: "s1" });
    expect(find(second.stages, "s3").entries).toEqual([
      { kind: "ranks", stageId: "s1", ranks: [5, 6, 7, 8] },
    ]);
    expect(find(second.stages, "s3").name).toBe("淘汰赛 2");
    expect(problems(second.stages)).toEqual([]);
  });

  it("分组后面一次接走一整组，第二个小组照着第一个来", () => {
    const split = withFormat(template("league", 8)[0]!, "split");
    const first = addStage([split], { after: "s1" });
    const doubled = patch(first.stages, "s2", {
      format: { ...CEE_TOURNAMENT_FORMATS.league, legs: 2 },
    });
    const second = addStage(doubled, { after: "s1" });
    expect(second.stages.map(({ name }) => name)).toEqual(["循环赛", "小组赛 A", "小组赛 B"]);
    expect(ranksOf(second.stages, "s2")).toEqual([[1, 2, 3, 4]]);
    expect(ranksOf(second.stages, "s3")).toEqual([[5, 6, 7, 8]]);
    expect(find(second.stages, "s3").format).toMatchObject({ kind: "league", legs: 2 });
  });

  it("一次给每一组都开好阶段，已经有去处的不重开", () => {
    const [split] = template("groups", 12);
    const all = fanOut([split!], "s1");
    expect(all.map(({ name }) => name)).toEqual(["分组", "小组赛 A", "小组赛 B", "小组赛 C"]);
    expect(problems(all)).toEqual([]);
    expect(fanOut(all, "s1")).toBe(all);
  });

  it("组数多于人数时只接走有人的组，补足人数后新组仍待安排", () => {
    const split: CEETournamentStage = {
      ...template("league", 2)[0]!,
      format: { kind: "split", groups: 3 },
    };
    // 先检查剩余组，避免回归时让空组进入旧的批量创建循环。
    expect(idleGroups([split], split)).toEqual([[1], [2]]);
    const all = fanOut([split], split.id);
    expect(all.slice(1).map(({ id }) => ranksOf(all, id))).toEqual([[[1]], [[2]]]);
    expect(fanOut(all, split.id)).toBe(all);
    const larger = patch(all, split.id, {
      entries: [{ kind: "seeds", count: 6, entrantIds: [] }],
    });
    expect(larger.slice(1).map(({ id }) => ranksOf(larger, id))).toEqual([[[1, 2]], [[3, 4]]]);
    expect(idleGroups(larger, larger[0]!)).toEqual([[5, 6]]);
  });

  it("批量创建与编辑器的阶段上限一致，放不下整批时保留原稿", () => {
    const [split] = template("groups", 8);
    const other = template("league", 4)[0]!;
    const stages = [
      split!,
      ...Array.from({ length: LIMITS.stages - 2 }, (_, index) => ({ ...other, id: `a${index}` })),
    ];
    expect(fanOut(stages, split!.id)).toBe(stages);
    expect(fanOut(stages.slice(0, -1), split!.id)).toHaveLength(LIMITS.stages);
  });

  it("编号不重用已经存着的", () => {
    const saved = ["s1", "s4", "a"].map((id) => ({ id }));
    expect(addStage([], { saved }).id).toBe("s5");
    const [first, second] = fromTemplate(template("swiss", 16), saved);
    expect([first!.id, second!.id]).toEqual(["s5", "s6"]);
    expect(second!.entries).toMatchObject([{ stageId: "s5" }]);
  });
});

describe("复制成同级的阶段", () => {
  it("来源往后顺延，也接到同一个去处，名字接着编号", () => {
    const [split, a, , playoffs] = template("groups", 8);
    const one = [split!, a!, withEntries(playoffs!, [playoffs!.entries[0]!])];
    const { stages, id } = duplicateStage(one, "s2");
    expect(id).toBe("s5");
    expect(stages.map(({ name }) => name)).toEqual(["分组", "小组赛 A", "小组赛 B", "淘汰赛"]);
    expect(find(stages, id).entries).toEqual([
      { kind: "ranks", stageId: "s1", ranks: [5, 6, 7, 8] },
    ]);
    expect(find(stages, "s4").entries).toEqual([
      { kind: "ranks", stageId: "s2", ranks: [1, 2] },
      { kind: "ranks", stageId: "s5", ranks: [1, 2] },
    ]);
    expect(problems(stages)).toEqual([]);
  });

  it("没有编号的名字补上 A 和 B，直接参赛的种子不跟着复制", () => {
    const [league] = template("league", 4);
    const filled = withEntries(league!, [
      { kind: "seeds", count: 4, entrantIds: ["x", "y"], headStart: 5 },
    ]);
    const { stages, id } = duplicateStage([filled], "s1");
    expect(stages.map(({ name }) => name)).toEqual(["循环赛 A", "循环赛 B"]);
    expect(find(stages, id).entries).toEqual([
      { kind: "seeds", count: 4, entrantIds: [], headStart: 5 },
    ]);
  });
});

describe("连线", () => {
  const groups = (): StageDraft => {
    const first = addStage([], { entrants: 4 });
    const second = duplicateStage(first.stages, first.id);
    return addStage(second.stages, { entrants: 6 }).stages;
  };

  it("第一条来源顶掉还没填人的占位名额，之后的接着加", () => {
    const one = linkStages(groups(), "s1", "s3");
    expect(find(one, "s3").entries).toEqual([{ kind: "ranks", stageId: "s1", ranks: [1, 2] }]);
    const two = linkStages(one, "s2", "s3");
    expect(ceeTournamentStageSize(find(two, "s3"))).toBe(4);
    expect(problems(two)).toEqual([]);
  });

  it("填过人的直接参赛名额留着", () => {
    const seeded = patch(groups(), "s3", {
      entries: [{ kind: "seeds", count: 2, entrantIds: ["x"] }],
    });
    expect(ceeTournamentStageSize(find(linkStages(seeded, "s1", "s3"), "s3"))).toBe(4);
  });

  it("接回自己、接成圈、接过了与参赛单位不同都不行，草稿不变", () => {
    const linked = linkStages(groups(), "s1", "s3");
    expect(linkProblem(linked, "s1", "s1")).toBe("要接到另一个阶段");
    expect(linkProblem(linked, "s1", "s3")).toBe("已经接上了");
    expect(linkProblem(linked, "s3", "s1")).toBe("不能接回前面的阶段");
    expect(linkStages(linked, "s3", "s1")).toBe(linked);
    const solo = setUnit(linked, "s2", "solo");
    expect(linkProblem(solo, "s2", "s3")).toBe("参赛单位不同，不能相连");
    expect(linkProblem(linked, "s2", "s3")).toBeNull();
  });

  it("换参赛单位带上整条赛程，排好的种子清空，名额与带分留着，旁边的赛程不动", () => {
    const linked = linkStages(groups(), "s1", "s3");
    const seeded = patch(linked, "s1", {
      entries: [{ kind: "seeds", count: 4, entrantIds: ["x"], headStart: 5 }],
    });
    const solo = setUnit(seeded, "s3", "solo");
    expect(solo.map(({ unit }) => unit)).toEqual(["solo", "team", "solo"]);
    expect(find(solo, "s1").entries).toEqual([
      { kind: "seeds", count: 4, entrantIds: [], headStart: 5 },
    ]);
  });
});

describe("删除与断开", () => {
  it("删掉来源后下游补回同样多的名额", () => {
    const { stages } = addStage(template("league", 8), { after: "s1" });
    const left = removeStage(stages, "s1");
    expect(left).toHaveLength(1);
    expect(left[0]!.entries).toEqual([{ kind: "seeds", count: 4, entrantIds: [] }]);
  });

  it("还有别的来源时只断开那一条", () => {
    const left = removeStage(template("groups", 8), "s2");
    expect(find(left, "s4").entries).toEqual([{ kind: "ranks", stageId: "s3", ranks: [1, 2] }]);
  });

  it("断开最后一条来源，至少留两个名额", () => {
    const stage: CEETournamentStage = {
      ...template("single", 4)[0]!,
      entries: [{ kind: "ranks", stageId: "x", ranks: [1] }],
    };
    expect(dropEntry(stage, 0).entries).toEqual([{ kind: "seeds", count: 2, entrantIds: [] }]);
  });
});

describe("换打法", () => {
  const [eight] = template("double", 8);

  it("每场几方与局数沿用，其余取这种打法的缺省", () => {
    const brawl = withHeat(eight!, 4);
    expect(brawl.format).toMatchObject({ kind: "double", size: 4, keep: 2, until: 1 });
    expect(withFormat(brawl, "league").format).toEqual({
      kind: "league",
      size: 4,
      legs: 1,
      bestOf: 3,
      points: [3, 2, 1, 0],
    });
    expect(withFormat(brawl, "swiss").format).toMatchObject({ size: 4, up: 2, down: 2, wins: 2 });
    expect(withFormat(eight!, "split").format).toEqual({ kind: "split", groups: 2 });
  });

  it("人数一变，凑不出来的几强换成最接近的一档", () => {
    const four = patch([eight!], "s1", {
      format: { ...eight!.format, until: 4 } as never,
    })[0]!;
    const shrunk = withEntries(four, [{ kind: "seeds", count: 4, entrantIds: [] }]);
    expect(shrunk.format).toMatchObject({ until: 2 });
    expect(problems([shrunk])).toEqual([]);
  });
});

it("还没排进直接参赛名额的，按参赛单位分别算", () => {
  const seeded = patch(template("single", 4), "s1", {
    entries: [{ kind: "seeds", count: 4, entrantIds: ["b"] }],
  });
  expect(unseeded(seeded, "team", ["a", "b", "c"])).toEqual(["a", "c"]);
  expect(unseeded(seeded, "solo", ["b"])).toEqual(["b"]);
});

describe("改分组", () => {
  const groups = template("groups", 12);
  const seeds = (count: number) => [{ kind: "seeds" as const, count, entrantIds: [] }];

  it("人数或组数变了，各组仍去原来的阶段，一路接到后面", () => {
    const larger = patch(groups, "s1", { entries: seeds(15) });
    expect(["s2", "s3", "s4"].map((id) => ranksOf(larger, id)[0])).toEqual([
      [1, 2, 3, 4, 5],
      [6, 7, 8, 9, 10],
      [11, 12, 13, 14, 15],
    ]);
    expect(problems(larger)).toEqual([]);
    const fewer = patch(groups, "s1", { format: { kind: "split", groups: 2 } });
    expect(ranksOf(fewer, "s2")).toEqual([[1, 2, 3, 4, 5, 6]]);
    expect(ranksOf(fewer, "s3")).toEqual([[7, 8, 9, 10, 11, 12]]);
    // 没了的那一组由主办方决定删掉还是改接，这里只指出来。
    expect(ranksOf(fewer, "s4")).toEqual([[9, 10, 11, 12]]);
    expect(problems(fewer)).not.toEqual([]);
  });

  it("挑着名次接走的不去猜", () => {
    const picked = patch(groups, "s2", {
      entries: [{ kind: "ranks", stageId: "s1", ranks: [1, 5, 9] }],
    });
    const larger = patch(picked, "s1", { entries: seeds(15) });
    expect(ranksOf(larger, "s2")).toEqual([[1, 5, 9]]);
  });
});

describe("排种子", () => {
  const players = [
    { id: "a", teamId: "x" },
    { id: "b", teamId: "y" },
    { id: "c", teamId: "x" },
    { id: "d", teamId: null },
  ];

  it("团队赛的名次排到个人赛里：同队的挨着，没有队伍的不在内；反过来取队伍", () => {
    expect(seedsFromRanking(["y", "x"], "solo", players)).toEqual(["b", "a", "c"]);
    expect(seedsFromRanking(["c", "d", "b", "a"], "team", players)).toEqual(["x", "y"]);
  });

  it("打乱后一个不多一个不少，原来的次序不动", () => {
    const ids = ["a", "b", "c", "d"];
    const rolls = [0.99, 0, 0.5];
    const next = shuffled(ids, () => rolls.shift()!);
    expect(next).not.toEqual(ids);
    expect([...next].sort()).toEqual(ids);
    expect(ids).toEqual(["a", "b", "c", "d"]);
  });
});
