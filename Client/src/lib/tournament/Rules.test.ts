import { describe, expect, it } from "vitest";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import {
  applyRules,
  matchRuleVariants,
  paceText,
  patchFullRules,
  ruleFacts,
  ruleProblems,
  rulesProblem,
  ruleVariants,
  splitWinRule,
  stageRuleSheets,
  tournamentContest,
  winLabel,
  type RuleContest,
} from "./Rules";

const { view } = tournamentScene("playoffs");
const { rules, stages, matches } = view;

describe("规则的说法", () => {
  it("作答是否实时公开不影响观众看到答案的时机", () => {
    for (const spectate of ["live", "settled"] as const) {
      const flow = { ...rules.flow, spectate };
      expect(ruleFacts("flow", { ...rules, flow }, "duel")).toContain(
        "本题结束后公布答案，开 X 光时仅本场裁判和导播可提前查看"
      );
    }
  });

  it("平时不写没有特别之处的几句，和上一级不一样时才说", () => {
    expect(ruleFacts("scoring", rules, "duel")).toContain("猜到同系列 1 分");
    const plain = { ...rules.scoring, franchisePoints: 0 };
    expect(ruleFacts("scoring", { ...rules, scoring: plain }, "duel").join()).not.toContain(
      "同系列不给分"
    );
    expect(ruleVariants(rules, { scoring: plain }, "duel")).toEqual([
      { section: "scoring", facts: ["猜到同系列不给分"] },
    ]);
  });

  it("打多久只写算得出的：最少几题、一题最多多久，不限时就不写上限", () => {
    const pace = (
      win: (typeof rules.scoring)["win"],
      { points = [3, 1], attempts = 8, limit = 60 } = {}
    ) =>
      paceText({
        scoring: {
          ...rules.scoring,
          win,
          exactPoints: points[0]!,
          franchisePoints: points[1]!,
        },
        settings: { ...rules.settings, maxAttempts: attempts, timeLimit: limit },
      });
    const race = { mode: "matchPoint" as const, target: 10, clinch: false };
    expect(pace(race)).toBe("最快 4 题打完一局，一题最多 8 分钟");
    // 拿到赛点那一题不能当场赢，要再多一题。
    expect(pace({ ...race, clinch: true })).toBe("最快 5 题打完一局，一题最多 8 分钟");
    expect(pace(race, { points: [1, 2] })).toContain("最快 5 题");
    expect(pace(race, { limit: 0 })).toBe("最快 4 题打完一局");
    expect(pace(race, { attempts: 5, limit: 45 })).toContain("一题最多 3 分 45 秒");
    expect(pace({ mode: "questions", count: 6 }, { attempts: 1, limit: 30 })).toBe(
      "一局固定 6 题，一题最多 30 秒"
    );
    expect(pace({ mode: "clock", minutes: 20 })).toBe(
      "一局答题满 20 分钟，打完手上这一题就结束，一题最多 8 分钟"
    );
  });

  it("写了覆盖但内容相同的不算不一样；线索变了整份列出", () => {
    expect(ruleVariants(rules, { flow: { ...rules.flow } }, "duel")).toEqual([]);
    const [clues] = ruleVariants(rules, { clues: rules.clues.slice(0, 2) }, "duel");
    expect(clues).toEqual({ section: "clues", facts: ["性别", "人气"] });
    const both = { flow: { ...rules.flow, autoStart: true }, clues: rules.clues.slice(0, 2) };
    expect(ruleVariants(rules, both, "duel").map(({ section }) => section)).toEqual([
      "clues",
      "flow",
    ]);
  });

  it("裁判出题的不写抽题范围，开着自动开题也写由裁判开", () => {
    const picking = {
      ...rules,
      settings: { ...rules.settings, answerMode: "manual" as const },
      flow: { ...rules.flow, autoStart: true },
    };
    expect(ruleFacts("settings", picking, "duel")[0]).toBe("裁判出题");
    expect(ruleFacts("settings", picking, "duel").join()).not.toContain(
      String(rules.settings.startYear)
    );
    expect(ruleFacts("flow", picking, "duel").join()).not.toContain("自动开题");
    expect(ruleFacts("flow", { ...rules, flow: picking.flow }, "duel")).toContain("人齐自动开题");
  });

  it("混战没有加时：打平写成一题一题加赛，只改了加时的不算另有规定", () => {
    const facts = (contest: RuleContest) =>
      ruleFacts("scoring", rules, contest).filter((fact) => /加时先|加赛$/.test(fact));
    const [duel] = facts("duel");
    expect(facts("duel")).toEqual([expect.stringMatching(/^加时先/)]);
    expect(facts("brawl")).toEqual(["名次线上打平的几方一题一题加赛"]);
    expect(facts("both")).toEqual([`一对一${duel}`, "混战名次线上打平的几方一题一题加赛"]);
    const other =
      rules.scoring.overtime.mode === "race"
        ? { mode: "mr3" as const }
        : { mode: "race" as const, target: 4 };
    const scoring = { ...rules.scoring, overtime: other };
    expect(ruleVariants(rules, { scoring }, "duel")).toHaveLength(1);
    expect(ruleVariants(rules, { scoring }, "brawl")).toEqual([]);
  });

  it("每题清空时说明系列仅在本题内锁定", () => {
    const bans = { every: 1, onOvertime: true, betweenGames: true };
    const scoring = { ...rules.scoring, bans };
    expect(ruleFacts("scoring", { ...rules, scoring }, "duel").at(-1)).toBe(
      "每题独立，本方猜错的系列在本题内锁定，下一题清空"
    );
  });

  it("什么时候清空锁住的系列也照打法写：混战没有加时，也不换局", () => {
    const bans = { every: null, onOvertime: true, betweenGames: true };
    const text = (contest: RuleContest) =>
      ruleFacts("scoring", { ...rules, scoring: { ...rules.scoring, bans } }, contest).at(-1);
    expect(text("duel")).toBe("猜到过的系列对本方锁住，进加时、换局就清空");
    expect(text("brawl")).toBe("猜到过的系列对本方锁住，进加赛就清空");
    expect(text("both")).toBe("猜到过的系列对本方锁住，进加时或加赛、换局就清空");
  });

  it("赛事打的是一对一还是混战照各阶段算，只分组的不算，还没排的按一对一写", () => {
    const formats = (moment: "drawn" | "brawls" | "playoffs") =>
      tournamentScene(moment).view.stages.map(({ format }) => ({ format }));
    const split = formats("drawn").filter(({ format }) => format.kind === "split");
    const brawls = formats("brawls").filter(
      ({ format }) => format.kind !== "split" && format.size > 2
    );
    const duels = formats("playoffs").filter(
      ({ format }) => format.kind !== "split" && format.size === 2
    );
    for (const list of [split, brawls, duels]) expect(list.length).toBeGreaterThan(0);
    expect(tournamentContest([])).toBe("duel");
    expect(tournamentContest([...split, ...brawls])).toBe("brawl");
    expect(tournamentContest(duels)).toBe("duel");
    expect(tournamentContest([...brawls, ...duels])).toBe("both");
  });

  it("各阶段不同的分别列出，一样的并成一条", () => {
    const playoffs = stageRuleSheets(rules, stages).find(({ stages }) =>
      stages.some(({ name }) => name === "淘汰赛")
    );
    expect(playoffs!.variants.map(({ section }) => section)).toEqual(["scoring"]);
    expect(playoffs!.variants[0]!.facts).toEqual(["先到 12 分拿到赛点，再猜中一题获胜"]);

    const flow = { ...rules.flow, autoStart: true };
    const { format } = stages[0]!;
    const groups = [
      { id: "a", name: "A 组" },
      { id: "b", name: "B 组" },
    ];
    expect(
      stageRuleSheets(
        rules,
        groups.map((group) => ({ ...group, format, rules: { flow } }))
      )
    ).toEqual([{ stages: groups, variants: [{ section: "flow", facts: ["人齐自动开题"] }] }]);
  });

  it("单独改过规则的一场，与它所在阶段的规则比", () => {
    const special = matches.find(({ overrides }) => overrides.scoring)!;
    expect(matchRuleVariants(special, rules, stages)).toEqual({
      bestOf: null,
      variants: [{ section: "scoring", facts: ["先到 15 分拿到赛点，再猜中一题获胜"] }],
    });
    const show = { nodeId: null, entrantIds: ["甲", "乙"], overrides: { bestOf: 3 as const } };
    expect(matchRuleVariants(show, rules, stages)).toEqual({ bestOf: "BO3", variants: [] });
  });

  it("「胜负」一行写过的不再列一遍，只说是单独定的；其余几条照样列", () => {
    const special = matches.find(({ overrides }) => overrides.scoring)!;
    const scoring = { ...special.overrides.scoring!, franchisePoints: 0 };
    const stage = stages.find(({ nodes }) => nodes.some(({ id }) => id === special.nodeId))!;
    const usual = applyRules(rules, stage.rules);
    const split = (overrides: (typeof special)["overrides"]) =>
      splitWinRule(
        matchRuleVariants({ ...special, overrides }, rules, stages),
        applyRules(usual, overrides).scoring.win
      );
    expect(split(special.overrides)).toEqual({ winning: true, rest: [] });
    expect(split({ scoring })).toEqual({
      winning: true,
      rest: [{ section: "scoring", facts: ["猜到同系列不给分"] }],
    });
    expect(split({ bestOf: 5 })).toEqual({ winning: true, rest: [] });
    expect(split({ scoring: { ...usual.scoring, franchisePoints: 0 } }).winning).toBe(false);
    expect(split({})).toEqual({ winning: false, rest: [] });
  });

  it("年份倒挂、目录还没同步时说出问题，没改题目的不查", () => {
    const { settings } = rules;
    expect(rulesProblem({})).toBeNull();
    expect(rulesProblem({ settings })).toBeNull();
    expect(rulesProblem({ settings: { ...settings, startYear: 2020, endYear: 2010 } })).toContain(
      "年份"
    );
    const directory = { ...settings, useIndex: true };
    expect(rulesProblem({ settings: { ...directory, indexId: null } })).toContain("同步");
    expect(rulesProblem({ settings: { ...directory, indexId: 7 } })).toBeNull();
  });

  it("人气区间逐级沿用，写明不限才取消；裁判出题时不列", () => {
    const limited = {
      ...rules,
      settings: { ...rules.settings, answerMode: "random" as const },
      answerPopularity: { min: 100, max: 500 },
    };
    const lifted = { answerPopularity: { min: null, max: null } };
    expect(applyRules(limited, {}).answerPopularity).toEqual({ min: 100, max: 500 });
    expect(applyRules(limited, lifted).answerPopularity).toEqual(lifted.answerPopularity);
    expect(ruleFacts("answerPopularity", limited, "duel")).toEqual(["角色人气 100–500"]);
    expect(ruleFacts("answerPopularity", applyRules(limited, lifted), "duel")).toEqual([]);
    expect(ruleVariants(limited, lifted, "duel")).toEqual([
      { section: "answerPopularity", facts: ["角色人气不限"] },
    ]);
    const settings = { ...limited.settings, answerMode: "manual" as const };
    expect(ruleFacts("answerPopularity", { ...limited, settings }, "duel")).toEqual([]);
  });

  it("开赛时还没有人气区间的对局算不限，不跟着后来的赛事规则变", () => {
    const random = { ...rules, settings: { ...rules.settings, answerMode: "random" as const } };
    const begun = { nodeId: null, entrantIds: ["甲", "乙"], overrides: {}, frozenRules: random };
    const later = { ...random, answerPopularity: { min: 100, max: null } };
    expect(matchRuleVariants(begun, later, []).variants).toEqual([
      { section: "answerPopularity", facts: ["角色人气不限"] },
    ]);
  });

  it("题目与人气各有问题时都报出来，写满的规则不留两头都空的区间", () => {
    const settings = { ...rules.settings, startYear: 2020, endYear: 2010 };
    const answerPopularity = { min: 2, max: 1 };
    expect(ruleProblems({ settings, answerPopularity }).map(({ section }) => section)).toEqual([
      "settings",
      "answerPopularity",
    ]);
    expect(rulesProblem({ answerPopularity })).toContain("人气");
    expect(
      patchFullRules({ ...rules, answerPopularity }, { answerPopularity: { min: null, max: null } })
    ).not.toHaveProperty("answerPopularity");
    const zero = { answerPopularity: { min: 0, max: null } };
    expect(patchFullRules(rules, zero)).toMatchObject(zero);
  });

  it("血战模式开启时属常态，关闭时写明首位猜中即结算并算作差异", () => {
    const nonstop = { ...rules, settings: { ...rules.settings, nonstopMode: true } };
    const single = { ...rules, settings: { ...rules.settings, nonstopMode: false } };
    expect(ruleFacts("settings", nonstop, "duel")).not.toContain("血战模式");
    expect(ruleFacts("settings", single, "duel")).toContain("首位猜中即结算");
    expect(ruleVariants(nonstop, { settings: single.settings }, "duel")).toEqual([
      { section: "settings", facts: ["首位猜中即结算"] },
    ]);
    expect(ruleVariants(single, { settings: nonstop.settings }, "duel")).toEqual([
      { section: "settings", facts: ["血战模式"] },
    ]);
  });

  it("三种获胜条件各有短写", () => {
    expect(winLabel({ mode: "matchPoint", target: 30, clinch: true })).toBe("赛点 30 分");
    expect(winLabel({ mode: "matchPoint", target: 30, clinch: false })).toBe("先到 30 分");
    expect(winLabel({ mode: "clock", minutes: 20 })).toBe("限时 20 分钟");
    expect(winLabel({ mode: "questions", count: 12 })).toBe("共 12 题");
  });
});
