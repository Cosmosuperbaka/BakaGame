import { describe, expect, it } from "vitest";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { copyFullRules, copyRuleOverrides, ruleCopySources } from "./RuleCopy";

const { view } = tournamentScene("playoffs");

describe("规则复制", () => {
  it("收集赛事、非分组阶段与对局，并排除正在编辑的自身", () => {
    const stage = view.stages.find(({ format }) => format.kind !== "split")!;
    const match = view.matches[0]!;
    const all = ruleCopySources(view);
    expect(all.some((source) => source.key === "tournament")).toBe(true);
    expect(all.some((source) => source.key === `stage:${stage.id}`)).toBe(true);
    expect(all.some((source) => source.key === `match:${match.id}`)).toBe(true);
    expect(
      all.some((source) =>
        view.stages.some(
          (item) => item.format.kind === "split" && source.key === `stage:${item.id}`
        )
      )
    ).toBe(false);

    const filtered = ruleCopySources(view, {
      excludeStageId: stage.id,
      excludeMatchId: match.id,
    });
    expect(filtered.some((source) => source.key === `stage:${stage.id}`)).toBe(false);
    expect(filtered.some((source) => source.key === `match:${match.id}`)).toBe(false);
  });

  it("预览按赛事、阶段、单场逐级取题目设置，单场与通用值相同也保留来源", () => {
    const match = view.matches.find(({ nodeId }) => nodeId !== null)!;
    const stage = view.stages.find(({ nodes }) => nodes.some(({ id }) => id === match.nodeId))!;
    const off = { ...view.rules.settings, nonstopMode: false };
    const sources = ruleCopySources({
      rules: { ...view.rules, settings: off },
      stages: [{ ...stage, rules: { settings: { ...off, nonstopMode: true } } }],
      matches: [
        { ...match, id: "inherited", begun: false, overrides: {} },
        { ...match, id: "own", begun: false, overrides: { settings: off } },
      ],
    });
    expect(
      sources.map(({ key, settingsFrom, rules }) => [key, settingsFrom, rules.settings.nonstopMode])
    ).toEqual([
      ["tournament", "赛事通用", false],
      [`stage:${stage.id}`, "阶段单独规定", true],
      ["match:inherited", "阶段单独规定", true],
      ["match:own", "本场单独规定", false],
    ]);
  });

  it("已开赛对局优先复制开赛规则，不把当前默认或编辑草稿当成实战规则", () => {
    const original = view.matches[0]!;
    const bans = { every: null, onOvertime: false, betweenGames: false };
    const frozenRules = { ...view.rules, scoring: { ...view.rules.scoring, bans } };
    const scoring = { ...view.rules.scoring, bans: { ...bans, every: 1 } };
    const overrides = { scoring, bestOf: 3 as const };
    const match = { ...original, begun: true, overrides, frozenRules };
    const source = ruleCopySources({ ...view, matches: [match] }).at(-1)!;
    expect(source.settingsFrom).toBe("开赛时规则");
    expect(copyFullRules(source, "scoring", view.rules).scoring.bans?.every).toBeNull();
    expect(copyRuleOverrides(source, "all", {}).scoring?.bans?.every).toBeNull();
    expect(match.overrides.scoring.bans.every).toBe(1);
    expect(match.draft).toBe(original.draft);
    const fallback = { ...original, begun: true, overrides };
    const current = ruleCopySources({ ...view, matches: [fallback] }).at(-1)!;
    expect(current.rules.scoring.bans?.every).toBe(1);
    expect(current.rules).not.toHaveProperty("bestOf");
  });

  it("按单段深拷贝覆盖项，不牵连其它段，且强制关闭同步模式", () => {
    const source = ruleCopySources(view).find((item) => item.kind === "stage")!;
    const withSync = {
      rules: {
        ...source.rules,
        scoring: { ...source.rules.scoring, exactPoints: 9 },
        settings: { ...source.rules.settings, maxAttempts: 12, syncMode: true },
      },
    };
    const existing = { clues: ["gender" as const] };
    const onlyScoring = copyRuleOverrides(withSync, "scoring", existing);
    expect(onlyScoring.clues).toEqual(["gender"]);
    expect(onlyScoring.scoring?.exactPoints).toBe(9);
    expect(onlyScoring.settings).toBeUndefined();

    // 改返回值不影响来源对象
    onlyScoring.scoring!.exactPoints = 1;
    expect(withSync.rules.scoring.exactPoints).toBe(9);

    const onlySettings = copyRuleOverrides(withSync, "settings", existing);
    expect(onlySettings.settings?.maxAttempts).toBe(12);
    expect(onlySettings.settings?.syncMode).toBe(false);
  });

  it("来源不限人气时，复制到阶段写成明确不限，复制到通用规则则去掉区间", () => {
    const answerPopularity = { min: 100, max: null };
    const unlimited = { min: null, max: null };
    const { answerPopularity: _range, ...free } = view.rules;
    const limited = { ...free, answerPopularity };
    for (const scope of ["answerPopularity", "all"] as const) {
      expect(copyRuleOverrides({ rules: free }, scope, { answerPopularity })).toMatchObject({
        answerPopularity: unlimited,
      });
      expect(copyFullRules({ rules: free }, scope, limited)).not.toHaveProperty("answerPopularity");
      expect(copyFullRules({ rules: limited }, scope, free).answerPopularity).toEqual(
        answerPopularity
      );
    }
  });

  it("赛事通用规则可单独或全部复制来源数值", () => {
    const source = ruleCopySources(view).find((item) => item.kind === "match")!;
    const patched = {
      rules: {
        ...source.rules,
        scoring: { ...source.rules.scoring, exactPoints: 7 },
        settings: { ...source.rules.settings, nonstopMode: false, syncMode: true },
      },
    };
    const single = copyFullRules(patched, "scoring", view.rules);
    expect(single.scoring.exactPoints).toBe(7);
    expect(single.settings).toBe(view.rules.settings);

    const all = copyFullRules(patched, "all", view.rules);
    expect(all.scoring.exactPoints).toBe(7);
    expect(all.settings.nonstopMode).toBe(false);
    expect(all.settings.syncMode).toBe(false);
    expect(all.clues).toEqual(source.rules.clues);
    expect(all.flow).toEqual(source.rules.flow);
  });
});
