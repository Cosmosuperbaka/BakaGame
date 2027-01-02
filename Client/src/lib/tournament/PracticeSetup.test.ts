import { describe, expect, it } from "vitest";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import {
  applyPracticeTemplate,
  capturePracticeScope,
  defaultPracticeSetup,
  hasPracticeScopeChanged,
  PRACTICE_DEFAULT_TITLE,
  practiceTemplateSources,
  sanitizePracticeSetup,
  validatePracticeSetup,
} from "./PracticeSetup";

describe("PracticeSetup", () => {
  it("defaultPracticeSetup 强制关闭同步模式并按队伍/个人给出合理席位", () => {
    const { view } = tournamentScene("playoffs", "referee");
    const setup = defaultPracticeSetup({
      ...view,
      rules: { ...view.rules, settings: { ...view.rules.settings, syncMode: true } },
    });
    expect(setup.title).toBe(PRACTICE_DEFAULT_TITLE);
    expect(setup.rules.settings.syncMode).toBe(false);
    expect(setup.sides).toHaveLength(2);
    expect(setup.sides[0]!.size).toBeGreaterThanOrEqual(1);
    expect(setup.cuts).toEqual([1]);
    expect(setup.bestOf).toBe(3);
  });

  it("practiceTemplateSources 按赛事通用、阶段、对局、未安排场次收集来源且跳过 split 与已占用场次", () => {
    const { view } = tournamentScene("playoffs", "referee");
    const sources = practiceTemplateSources(view);
    expect(sources[0]).toMatchObject({
      key: "tournament",
      kind: "tournament",
      group: "赛事",
      source: null,
    });
    expect(
      sources.some((item) => item.group === "阶段" && item.source && "stageId" in item.source)
    ).toBe(true);
    expect(
      sources.some((item) => item.group === "对局" && item.source && "matchId" in item.source)
    ).toBe(true);
    const usedNodeIds = new Set(view.matches.flatMap((m) => (m.nodeId ? [m.nodeId] : [])));
    for (const item of sources) {
      if (item.source && "nodeId" in item.source)
        expect(usedNodeIds.has(item.source.nodeId)).toBe(false);
    }
  });

  it("applyPracticeTemplate 支持整套、整段与单值粒度复制并维持不变量与 syncMode=false", () => {
    const { view } = tournamentScene("playoffs", "referee");
    const base = defaultPracticeSetup(view);
    const template = {
      ...base,
      title: "决赛模板",
      bestOf: 5 as const,
      pauseWithoutDirector: true,
      sides: [
        { name: "红队", size: 2, headStart: 3 },
        { name: "蓝队", size: 2, headStart: 0 },
        { name: "绿队", size: 1, headStart: 1 },
      ],
      cuts: [1, 2],
      rules: {
        ...base.rules,
        scoring: { ...base.rules.scoring, exactPoints: 9, franchisePoints: 4 },
        settings: {
          ...base.rules.settings,
          syncMode: true,
          nonstopMode: false,
          maxAttempts: 6,
          timeLimit: 45,
          subjectTagNum: 5,
          characterTagNum: 2,
          startYear: 2010,
        },
        flow: {
          ...base.rules.flow,
          spectate: "live" as const,
          autoStart: !base.rules.flow.autoStart,
        },
      },
    };

    const onlyTimeLimit = applyPracticeTemplate(base, template, "settings.timeLimit");
    expect(onlyTimeLimit.rules.settings.timeLimit).toBe(45);
    expect(onlyTimeLimit.rules.settings.maxAttempts).toBe(base.rules.settings.maxAttempts);
    expect(onlyTimeLimit.rules.settings.nonstopMode).toBe(base.rules.settings.nonstopMode);
    expect(onlyTimeLimit.rules.settings.syncMode).toBe(false);

    const onlyExact = applyPracticeTemplate(base, template, "scoring.exactPoints");
    expect(onlyExact.rules.scoring.exactPoints).toBe(9);
    expect(onlyExact.rules.scoring.franchisePoints).toBe(base.rules.scoring.franchisePoints);

    const lowExact = {
      ...base,
      rules: {
        ...base.rules,
        scoring: { ...base.rules.scoring, exactPoints: 2, franchisePoints: 1 },
      },
    };
    const clampedFranchise = applyPracticeTemplate(lowExact, template, "scoring.franchisePoints");
    expect(clampedFranchise.rules.scoring.franchisePoints).toBe(2);

    const onlyMaxAttempts = applyPracticeTemplate(base, template, "settings.maxAttempts");
    expect(onlyMaxAttempts.rules.settings.maxAttempts).toBe(6);
    expect(onlyMaxAttempts.rules.settings.timeLimit).toBe(base.rules.settings.timeLimit);

    const onlyNonstop = applyPracticeTemplate(base, template, "settings.nonstopMode");
    expect(onlyNonstop.rules.settings.nonstopMode).toBe(false);
    expect(onlyNonstop.rules.settings.syncMode).toBe(false);

    const onlyTagCounts = applyPracticeTemplate(base, template, "settings.tagCounts");
    expect(onlyTagCounts.rules.settings.subjectTagNum).toBe(5);
    expect(onlyTagCounts.rules.settings.characterTagNum).toBe(2);

    const onlyScope = applyPracticeTemplate(base, template, "settings.scope");
    expect(onlyScope.rules.settings.startYear).toBe(2010);
    expect(onlyScope.rules.settings.timeLimit).toBe(base.rules.settings.timeLimit);

    const onlySpectate = applyPracticeTemplate(base, template, "flow.spectate");
    expect(onlySpectate.rules.flow.spectate).toBe("live");
    expect(onlySpectate.rules.flow.autoStart).toBe(base.rules.flow.autoStart);

    const onlyBestOf = applyPracticeTemplate(base, template, "bestOf");
    expect(onlyBestOf.bestOf).toBe(5);
    expect(onlyBestOf.pauseWithoutDirector).toBe(false);

    const onlyCuts = applyPracticeTemplate(
      { ...base, sides: template.sides, bestOf: 1 },
      template,
      "cuts"
    );
    expect(onlyCuts.cuts).toEqual([1, 2]);

    const onlyPause = applyPracticeTemplate(base, template, "pauseWithoutDirector");
    expect(onlyPause.pauseWithoutDirector).toBe(true);
    expect(onlyPause.bestOf).toBe(3);

    const onlySides = applyPracticeTemplate(base, template, "sides");
    expect(onlySides.sides).toHaveLength(3);
    expect(onlySides.bestOf).toBe(1);
    expect(onlySides.cuts).toEqual([1, 2]);

    const all = applyPracticeTemplate(base, template, "all");
    expect(all.title).toBe("决赛模板");
    expect(all.bestOf).toBe(1);
    expect(all.rules.settings.syncMode).toBe(false);
    expect(all.sides).toHaveLength(3);
  });

  it("capturePracticeScope 与 hasPracticeScopeChanged 精确追踪目标项是否被修改", () => {
    const { view } = tournamentScene("playoffs", "referee");
    const base = defaultPracticeSetup(view);
    const snapTime = capturePracticeScope(base, "settings.timeLimit");

    const titleEdited = { ...base, title: "改了标题" };
    expect(hasPracticeScopeChanged(snapTime, titleEdited, "settings.timeLimit")).toBe(false);

    const timeEdited = {
      ...base,
      rules: { ...base.rules, settings: { ...base.rules.settings, timeLimit: 99 } },
    };
    expect(hasPracticeScopeChanged(snapTime, timeEdited, "settings.timeLimit")).toBe(true);

    const snapNonstop = capturePracticeScope(base, "settings.nonstopMode");
    expect(hasPracticeScopeChanged(snapNonstop, timeEdited, "settings.nonstopMode")).toBe(false);
    expect(
      hasPracticeScopeChanged(
        snapNonstop,
        {
          ...base,
          rules: {
            ...base.rules,
            settings: { ...base.rules.settings, nonstopMode: !base.rules.settings.nonstopMode },
          },
        },
        "settings.nonstopMode"
      )
    ).toBe(true);

    const snapExact = capturePracticeScope(base, "scoring.exactPoints");
    const otherScoreEdited = {
      ...base,
      rules: {
        ...base.rules,
        scoring: { ...base.rules.scoring, franchisePoints: base.rules.scoring.franchisePoints + 1 },
      },
    };
    expect(hasPracticeScopeChanged(snapExact, otherScoreEdited, "scoring.exactPoints")).toBe(false);

    const snapSpectate = capturePracticeScope(base, "flow.spectate");
    expect(
      hasPracticeScopeChanged(
        snapSpectate,
        {
          ...base,
          rules: { ...base.rules, flow: { ...base.rules.flow, spectate: "live" } },
        },
        "flow.spectate"
      )
    ).toBe(base.rules.flow.spectate !== "live");
  });

  it("人气区间可单独复制，来源没有就去掉，填错时不能开房", () => {
    const { view } = tournamentScene("playoffs", "referee");
    const setup = defaultPracticeSetup(view);
    const { answerPopularity: _range, ...rules } = setup.rules;
    const free = { ...setup, rules };
    const limited = { ...setup, rules: { ...rules, answerPopularity: { min: 0, max: 50 } } };
    const copied = applyPracticeTemplate(free, limited, "answerPopularity");
    expect(copied.rules.answerPopularity).toEqual({ min: 0, max: 50 });
    expect(applyPracticeTemplate(limited, free, "answerPopularity").rules).not.toHaveProperty(
      "answerPopularity"
    );
    const snapshot = capturePracticeScope(free, "answerPopularity");
    expect(hasPracticeScopeChanged(snapshot, free, "answerPopularity")).toBe(false);
    expect(hasPracticeScopeChanged(snapshot, limited, "answerPopularity")).toBe(true);
    expect(validatePracticeSetup(limited)).toBeNull();
    const reversed = { ...rules, answerPopularity: { min: 51, max: 50 } };
    expect(validatePracticeSetup({ ...setup, rules: reversed })).toContain("人气");
  });

  it("单项复制 exactPoints 若低于当前 franchisePoints 会钳制至不小于系列分且不改写系列分", () => {
    const { view } = tournamentScene("playoffs", "referee");
    const base = {
      ...defaultPracticeSetup(view),
      rules: {
        ...view.rules,
        scoring: { ...view.rules.scoring, exactPoints: 8, franchisePoints: 6 },
        settings: { ...view.rules.settings, syncMode: false, timeLimit: 35 },
      },
    };
    const template = {
      ...base,
      rules: {
        ...base.rules,
        scoring: { ...base.rules.scoring, exactPoints: 4, franchisePoints: 2 },
        settings: { ...base.rules.settings, syncMode: true, timeLimit: 90 },
      },
    };
    const next = applyPracticeTemplate(base, template, "scoring.exactPoints");
    expect(next.rules.scoring.exactPoints).toBe(6);
    expect(next.rules.scoring.franchisePoints).toBe(6);
    expect(next.rules.settings.timeLimit).toBe(35);
    expect(next.rules.settings.syncMode).toBe(false);
  });

  it("validatePracticeSetup 拦截空标题、重名、超上限总席位与混战多局", () => {
    const { view } = tournamentScene("playoffs", "referee");
    const valid = defaultPracticeSetup(view);
    expect(validatePracticeSetup(valid)).toBeNull();
    expect(validatePracticeSetup({ ...valid, title: "   " })).toBe("请填写训练房标题");
    expect(
      validatePracticeSetup({
        ...valid,
        sides: [
          { name: "甲队", size: 1, headStart: 0 },
          { name: "甲队", size: 1, headStart: 0 },
        ],
      })
    ).toContain("重复");
    expect(
      validatePracticeSetup({
        ...valid,
        sides: [
          { name: "甲队", size: 200, headStart: 0 },
          { name: "乙队", size: 100, headStart: 0 },
        ],
      })
    ).toContain("总席位数");
    expect(
      validatePracticeSetup({
        ...valid,
        bestOf: 3,
        sides: [
          { name: "甲", size: 1, headStart: 0 },
          { name: "乙", size: 1, headStart: 0 },
          { name: "丙", size: 1, headStart: 0 },
        ],
      })
    ).toContain("混战");

    const cleaned = sanitizePracticeSetup({
      ...valid,
      title: "  我的训练  ",
      bestOf: 5,
      sides: [
        { name: " 甲 ", size: 1, headStart: 0 },
        { name: " 乙 ", size: 1, headStart: 0 },
        { name: " 丙 ", size: 1, headStart: 0 },
      ],
      cuts: [2, 1, 5],
      rules: { ...valid.rules, settings: { ...valid.rules.settings, syncMode: true } },
    });
    expect(cleaned.title).toBe("我的训练");
    expect(cleaned.bestOf).toBe(1);
    expect(cleaned.cuts).toEqual([1, 2]);
    expect(cleaned.rules.settings.syncMode).toBe(false);
    expect(cleaned.sides.map((s) => s.name)).toEqual(["甲", "乙", "丙"]);
  });
});
