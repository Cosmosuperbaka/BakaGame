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
  it("本场个人预测只列实际出场者，整届预测仍按报名名单", () => {
    const match = waiting[0]!;
    const draftTop = { ...draft, kind: "statTop" as const, matchId: match.id };
    const originalId = predictionChoices(draftTop, context).memberIds[0]!;
    const sub = {
      originalId,
      originalLabel: "原选手",
      memberId: "temp",
      label: "外援",
      entrantId: match.entrantIds[0]!,
    };
    const next = { ...view, matches: [{ ...match, substitutions: [sub] }] };
    const ctx = { view: next, entrants: tournamentEntrants(next) };
    const choices = predictionChoices(draftTop, ctx);
    expect(choices.memberIds).toContain(sub.memberId);
    expect(choices.memberIds).not.toContain(originalId);
    expect(ctx.entrants.get(sub.memberId)?.name).toBe(sub.label);
    const total = predictionChoices({ ...draftTop, kind: "totalTop" }, ctx);
    expect(total.memberIds).toContain(originalId);
    expect(total.memberIds).not.toContain(sub.memberId);
  });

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
  it("最终冠军默认选中最后一个阶段", () => {
    const champion = predictionChoices({ ...draft, kind: "champion" }, context);
    expect(champion.stage?.id).toBe(view.stages.at(-1)?.id);
  });
  it("自己出题：支持单选、多选与判断（判断固定两项且互斥）", () => {
    const custom = { kind: "custom" as const, title: " 决赛会加时吗 ", options: "会\n\n 不会 " };
    expect(build(custom).spec).toMatchObject({
      selection: "single",
      title: "决赛会加时吗",
      options: ["会", "不会"],
    });
    expect(build({ ...custom, selection: "multiple", options: "甲\n乙\n丙" }).spec).toMatchObject({
      selection: "multiple",
      options: ["甲", "乙", "丙"],
    });
    expect(
      build({ ...custom, selection: "boolean", booleanOptions: [" 是 ", " 否 "] }).spec
    ).toMatchObject({
      selection: "boolean",
      options: ["是", "否"],
    });
    expect(
      build({ ...custom, selection: "boolean", booleanOptions: ["是", ""] }).problem
    ).toContain("相反");
    expect(
      build({ ...custom, selection: "boolean", booleanOptions: ["是", "是"] }).problem
    ).toContain("一样");
    expect(build({ ...custom, title: " " }).problem).not.toBeNull();
    expect(build({ ...custom, options: "会" }).problem).not.toBeNull();
    expect(build({ ...custom, options: "会\n会" }).problem).toContain("一样");
    expect(build({ ...custom, closeAt: NOW }).problem).not.toBeNull();
  });
});

it("一共押了多少不算预先垫的底；多选按组合彩池累加", () => {
  const option = (pool: number) => ({ id: String(pool), pool, backers: 0 });
  expect(predictionStakes({ options: [option(100), option(100)] })).toBe(0);
  expect(predictionStakes({ options: [option(400), option(110)] })).toBe(310);
  expect(
    predictionStakes({
      options: [option(0), option(0), option(0)],
      combinations: { total: 650, stakes: { "0,2": 100, "0": 150, "0,1,2": 100 } },
    })
  ).toBe(350);
});

it("自己出的题截止之后等着公布，别的自己会结算", () => {
  const custom = { kind: "custom" as const, title: "", options: [], closeAt: 0 };
  const winner = { kind: "winner" as const, matchId: "" };
  expect(predictionGroup({ spec: custom, status: "closed" })).toBe("answer");
  expect(predictionGroup({ spec: winner, status: "closed" })).toBe("closed");
  expect(predictionGroup({ spec: custom, status: "waiting" })).toBe("open");
  expect(predictionGroup({ spec: custom, status: "void" })).toBe("settled");
});
