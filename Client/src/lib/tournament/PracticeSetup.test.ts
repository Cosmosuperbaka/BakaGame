import { describe, expect, it } from "vitest";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import {
  applyPracticeTemplate,
  defaultPracticeSetup,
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

  it("practiceTemplateSources 按阶段、对局、未安排场次收集来源且跳过 split 与已占用场次", () => {
    const { view } = tournamentScene("playoffs", "referee");
    const sources = practiceTemplateSources(view);
    expect(sources.some((item) => item.group === "阶段" && "stageId" in item.source)).toBe(true);
    expect(sources.some((item) => item.group === "对局" && "matchId" in item.source)).toBe(true);
    const usedNodeIds = new Set(view.matches.flatMap((m) => (m.nodeId ? [m.nodeId] : [])));
    for (const item of sources) {
      if ("nodeId" in item.source) expect(usedNodeIds.has(item.source.nodeId)).toBe(false);
    }
  });

  it("applyPracticeTemplate 支持全部、局数与导播、参赛方与单段规则复制并强制 syncMode 为 false", () => {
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
        scoring: { ...base.rules.scoring, exactPoints: 9 },
        settings: { ...base.rules.settings, syncMode: true, nonstopMode: false },
      },
    };

    const onlyScoring = applyPracticeTemplate(base, template, "scoring");
    expect(onlyScoring.rules.scoring.exactPoints).toBe(9);
    expect(onlyScoring.sides).toEqual(base.sides);

    const onlySettings = applyPracticeTemplate(base, template, "settings");
    expect(onlySettings.rules.settings.syncMode).toBe(false);
    expect(onlySettings.rules.settings.nonstopMode).toBe(false);

    const onlySides = applyPracticeTemplate(base, template, "sides");
    expect(onlySides.sides).toHaveLength(3);
    expect(onlySides.bestOf).toBe(1);
    expect(onlySides.cuts).toEqual([1, 2]);

    const onlyFormat = applyPracticeTemplate(base, template, "format");
    expect(onlyFormat.bestOf).toBe(5);
    expect(onlyFormat.pauseWithoutDirector).toBe(true);
    expect(onlyFormat.cuts).toEqual([1]);

    const all = applyPracticeTemplate(base, template, "all");
    expect(all.title).toBe("决赛模板");
    expect(all.bestOf).toBe(1);
    expect(all.rules.settings.syncMode).toBe(false);
    expect(all.sides).toHaveLength(3);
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
