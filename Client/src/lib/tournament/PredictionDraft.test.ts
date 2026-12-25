import { describe, expect, it } from "vitest";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { tournamentEntrants } from "./Entrants";
import {
  chosenMembers,
  parseLine,
  predictionChoices,
  predictionDraft,
  predictionGroup,
  predictionSpec,
  predictionStakes,
  type PredictionDraft,
} from "./PredictionDraft";

const NOW = Date.UTC(2027, 0, 1);
const { view } = tournamentScene("league", "manager", NOW);
const context = { view, entrants: tournamentEntrants(view) };
const draft = { ...predictionDraft(NOW + 1000), line: "7.5" };
const build = (patch: Partial<PredictionDraft>) => {
  const next = { ...draft, ...patch };
  return predictionSpec(next, predictionChoices(next, context), NOW);
};
const waiting = view.matches.filter(({ begun }) => !begun);

describe("能选的对象", () => {
  it("只有还没开打的对局", () => {
    const { matches, match } = predictionChoices(draft, context);
    expect(matches.map(({ id }) => id)).toEqual(waiting.map(({ id }) => id));
    expect(match).toBe(matches[0]);
  });
  it("一对一不能猜名次", () => {
    expect(build({ kind: "place" }).problem).not.toBeNull();
    expect(build({ kind: "score", margin: 4 }).spec).toMatchObject({ kind: "score", margin: 4 });
  });
  it("单场只有上场的人，整个赛事是全部选手", () => {
    const single = predictionChoices({ ...draft, kind: "statLine" }, context);
    const total = predictionChoices({ ...draft, kind: "totalLine" }, context);
    expect(single.memberIds.length).toBeGreaterThan(1);
    expect(total.memberIds).toHaveLength(view.players.length);
  });
  it("选手太多时不替主办方挑，人数对了才行", () => {
    const total = { ...draft, kind: "totalTop" as const };
    const choices = predictionChoices(total, context);
    expect(chosenMembers(total, choices)).toEqual([]);
    expect(build(total).problem).toContain("两名");
    const memberIds = choices.memberIds.slice(0, 3);
    expect(build({ ...total, memberIds }).spec).toMatchObject({ memberIds });
  });
});

describe("填好没有", () => {
  it("线最多两位小数", () => {
    expect(["7.5", " 12 ", "0.25", "", "7.555", "-1", "多"].map(parseLine)).toEqual([
      7.5,
      12,
      0.25,
      null,
      null,
      null,
      null,
    ]);
    expect(build({ kind: "questions", line: "" }).problem).not.toBeNull();
    expect(build({ kind: "questions" }).spec).toMatchObject({ line: 7.5 });
  });
  it("自己出题：标题、两个不一样的选项、还没过的截止时刻", () => {
    const custom = { kind: "custom" as const, title: " 决赛会加时吗 ", options: "会\n\n 不会 " };
    expect(build(custom).spec).toMatchObject({ title: "决赛会加时吗", options: ["会", "不会"] });
    expect(build({ ...custom, title: " " }).problem).not.toBeNull();
    expect(build({ ...custom, options: "会" }).problem).not.toBeNull();
    expect(build({ ...custom, options: "会\n会" }).problem).toContain("一样");
    expect(build({ ...custom, closeAt: NOW }).problem).not.toBeNull();
  });
});

it("一共押了多少不算预先垫的底", () => {
  const option = (pool: number) => ({ id: String(pool), pool, backers: 0 });
  expect(predictionStakes({ options: [option(100), option(100)] })).toBe(0);
  expect(predictionStakes({ options: [option(400), option(110)] })).toBe(310);
});

it("自己出的题截止之后等着公布，别的自己会结算", () => {
  const custom = { kind: "custom" as const, title: "", options: [], closeAt: 0 };
  const winner = { kind: "winner" as const, matchId: "" };
  expect(predictionGroup({ spec: custom, status: "closed" })).toBe("answer");
  expect(predictionGroup({ spec: winner, status: "closed" })).toBe("closed");
  expect(predictionGroup({ spec: custom, status: "waiting" })).toBe("open");
  expect(predictionGroup({ spec: custom, status: "void" })).toBe("settled");
});
