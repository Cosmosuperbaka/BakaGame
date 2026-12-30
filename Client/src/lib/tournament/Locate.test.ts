import { describe, expect, it } from "vitest";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import type { TournamentMoment } from "@/stories/fixtures/CEETournament";
import { nodeTitle } from "./Labels";
import {
  begunAfter,
  locateMatch,
  matchName,
  matchNameText,
  matchViewName,
  playingName,
} from "./Locate";

const { view } = tournamentScene("playoffs");

describe("后面哪一场已经照这个赛果开打", () => {
  const finished = tournamentScene("finished").view;

  it("顺着席位的来源找；没有下一场的为空", () => {
    const next = begunAfter(finished, "p-u1-0")!;
    const { matches, stages } = finished;
    const node = stages
      .flatMap(({ nodes }) => nodes)
      .find(({ matchId }) => matchId === next.matchId)!;
    expect(node.slots.some(({ source }) => source && "node" in source)).toBe(true);
    expect(matches.find(({ id }) => id === next.matchId)!.begun).toBe(true);
    expect(begunAfter(finished, "gone")).toBeNull();
  });

  it("排好了还没开打的不算，那一场删得掉", () => {
    const matches = finished.matches.map((match) => ({ ...match, begun: false }));
    expect(begunAfter({ ...finished, matches }, "p-u1-0")).toBeNull();
  });

  it("中间隔着轮空的接着往下找", () => {
    const stage = finished.stages.find(({ id }) => id === "p")!;
    const from = (node: string) => [{ entrantId: null, source: { node, rank: 1 } }];
    const base = stage.nodes.find(({ matchId }) => matchId)!;
    const nodes = [
      { ...base, id: "p-a", slots: [] },
      { ...base, id: "p-b", status: "bye" as const, matchId: null, slots: from("p-a") },
      { ...base, id: "p-c", slots: from("p-b") },
    ];
    expect(begunAfter({ ...finished, stages: [{ ...stage, nodes }] }, "p-a")?.matchId).toBe(
      base.matchId
    );
  });
});

describe("找到一场对局", () => {
  it("原对局删掉后不跟随原场次，只有按场次打开时才跟随新安排", () => {
    const old = view.matches.find((item) => item.nodeId !== null)!;
    const target = { nodeId: old.nodeId, matchId: old.id };
    const replacement = { ...old, id: "replacement" };
    expect(locateMatch({ ...view, matches: [] }, target)).toBeNull();
    const next = { ...view, matches: [replacement] };
    expect(locateMatch(next, target)).toBeNull();
    expect(locateMatch(next, { ...target, matchId: null })?.match).toBe(replacement);
  });

  it("按场次找，还没安排对局的也找得到", () => {
    const empty = view.stages.flatMap(({ nodes }) => nodes).find(({ matchId }) => !matchId)!;
    const found = locateMatch(view, { nodeId: empty.id, matchId: null });
    expect(found?.node).toBe(empty);
    expect(found?.match).toBeUndefined();
  });

  it("按对局找到它所在的场次与阶段", () => {
    const match = view.matches.find(({ nodeId }) => nodeId?.startsWith("p-"))!;
    const found = locateMatch(view, { nodeId: null, matchId: match.id });
    expect(found).toMatchObject({ match, place: "淘汰赛", node: { id: match.nodeId } });
    expect(found!.title).not.toBe("");
  });

  it("表演赛用自己的标题，写明挂在哪个阶段；删掉的找不到", () => {
    const match = view.matches.find(({ exhibition }) => exhibition?.stageId)!;
    expect(locateMatch(view, { nodeId: null, matchId: match.id })).toMatchObject({
      title: match.title,
      place: "淘汰赛 · 表演赛",
      node: undefined,
    });
    const loose = { ...match, exhibition: { ...match.exhibition!, stageId: null } };
    expect(
      locateMatch({ ...view, matches: [loose] }, { nodeId: null, matchId: match.id })
    ).toMatchObject({ place: "表演赛", stage: undefined });
    const titled = (title: string) =>
      locateMatch({ ...view, matches: [{ ...match, title }] }, { nodeId: null, matchId: match.id })!
        .full;
    expect(titled("主播对抗赛")).toBe("表演赛 · 主播对抗赛");
    expect(titled("开幕表演赛")).toBe("开幕表演赛");
    expect(locateMatch(view, { nodeId: null, matchId: "gone" })).toBeNull();
  });
});

describe("一场对局叫什么", () => {
  it("不止一个阶段在比赛时带上阶段名，标题里写着的不再重复", () => {
    const title = "第 1 轮第 1 场";
    expect(matchName(title, "小组赛 A", 2)).toEqual({ tag: "小组赛 A", title });
    expect(matchName(title, "瑞士轮", 1)).toEqual({ tag: null, title });
    expect(matchName("小组赛 A 揭幕战", "小组赛 A", 2)).toEqual({
      tag: null,
      title: "小组赛 A 揭幕战",
    });
    expect(matchName(title, null, 2)).toEqual({ tag: null, title });
  });

  it("只能写一行字的地方，阶段写在前面", () => {
    expect(matchNameText({ tag: "淘汰赛", title: "决赛" })).toBe("淘汰赛 · 决赛");
    expect(matchNameText({ tag: null, title: "决赛" })).toBe("决赛");
  });

  it("主办方改过名字的用改过的；只用来分组的阶段不算比赛", () => {
    const match = view.matches.find(({ nodeId }) => nodeId?.startsWith("p-"))!;
    const named = {
      ...view,
      matches: view.matches.map((entry) =>
        entry === match ? { ...entry, title: "决胜之夜" } : entry
      ),
    };
    const at = { nodeId: match.nodeId, matchId: match.id };
    expect(locateMatch(named, at)).toMatchObject({
      title: "决胜之夜",
      name: { tag: "淘汰赛", title: "决胜之夜" },
      full: "淘汰赛 · 决胜之夜",
    });
    const [split] = tournamentScene("drawn").view.stages;
    const alone = [{ ...split!, nodes: [] }, view.stages.find(({ id }) => id === "p")!];
    expect(locateMatch({ ...named, stages: alone }, at)!.full).toBe("决胜之夜");
  });

  it("对局页的标题和别处一个样；表演赛只有自己的名字", () => {
    const match = { title: "决赛", stageName: "淘汰赛", stages: 4, exhibition: false };
    expect(matchViewName(match)).toEqual({ tag: "淘汰赛", title: "决赛" });
    expect(matchViewName({ ...match, exhibition: true })).toEqual({ tag: null, title: "决赛" });
  });

  it("大厅卡片上的也一样：分组的阶段不算，表演赛写明", () => {
    const stage = (kind: "split" | "swiss" | "double") =>
      ({ layer: 0, kind, unit: "team", size: 2, entrants: 8 }) as const;
    const shown = { title: "第 1 轮第 1 场", stageName: "小组赛 A" };
    expect(playingName(shown, [stage("swiss"), stage("double")]).tag).toBe("小组赛 A");
    expect(playingName(shown, [stage("split"), stage("swiss")]).tag).toBeNull();
    const show = (title: string) => playingName({ title, stageName: null }, [stage("swiss")]);
    expect(show("主播对抗赛")).toEqual({ tag: "表演赛", title: "主播对抗赛" });
    expect(show("主播表演赛").tag).toBeNull();
  });

  it("故事数据里没改过名字的对局，和赛程图上按轮次叫的一致", () => {
    const renamed = new Set(["决胜之夜", "四人混战"]);
    const moments: TournamentMoment[] = ["groups", "playoffs", "finished", "major", "brawls"];
    for (const moment of moments) {
      const { stages, matches } = tournamentScene(moment).view;
      for (const stage of stages)
        for (const node of stage.nodes) {
          const match = matches.find(({ id }) => id === node.matchId);
          if (match && !renamed.has(match.title)) expect(match.title).toBe(nodeTitle(node, stage));
        }
    }
  });
});
