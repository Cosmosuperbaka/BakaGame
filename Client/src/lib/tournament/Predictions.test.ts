import { describe, expect, it } from "vitest";
import type { CEETournamentBetSpec } from "@bakagame/shared";
import { CEE_TOURNAMENT_SCORING } from "@bakagame/shared/values";
import {
  panelScene,
  tournamentScene,
  type PanelMoment,
  type TournamentMoment,
} from "@/stories/fixtures/CEETournament";
import { tournamentEntrants } from "./Entrants";
import {
  closingText,
  closingWait,
  customSelection,
  expectedQuestions,
  isBetPrediction,
  isBooleanChoice,
  isFinalChampion,
  isMultipleChoice,
  matchPredictions,
  predictionChoiceText,
  predictionDetail,
  predictionKey,
  predictionOption,
  predictionPlace,
  predictionTitle,
  stagePredictions,
  suggestedPredictions,
  totalPredictions,
  type PredictionContext,
} from "./Predictions";

const contextOf = (moment: TournamentMoment): PredictionContext => {
  const { view } = tournamentScene(moment, "manager");
  return { view, entrants: tournamentEntrants(view) };
};
const playoffs = contextOf("playoffs");
const kinds = (specs: readonly CEETournamentBetSpec[]) => specs.map(({ kind }) => kind);
const betsIn = (moment: PanelMoment) =>
  panelScene(moment).predictions.predictions.filter(isBetPrediction);

describe("预测的说法", () => {
  it("已经开着的每一项，标题与每个选项都说得出名字", () => {
    for (const { spec, options } of betsIn("betting")) {
      const words = [
        predictionTitle(spec, playoffs),
        predictionPlace(spec, playoffs),
        ...options.map(({ id }) => predictionOption(spec, id, playoffs)),
      ];
      expect(words.filter((word) => !word || /已离开|已删除|undefined/.test(word))).toEqual([]);
      expect(new Set(words.slice(2)).size).toBe(options.length);
    }
  });

  it("自定义单选、多选、判断与最终冠军辅助方法口径正确", () => {
    const base = { kind: "custom" as const, title: "测试题", options: ["甲", "乙"], closeAt: 100 };
    expect(customSelection(base)).toBe("single");
    expect(isMultipleChoice(base)).toBe(false);
    expect(isBooleanChoice(base)).toBe(false);
    const multi = { ...base, selection: "multiple" as const, options: ["甲", "乙", "丙"] };
    expect(isMultipleChoice(multi)).toBe(true);
    expect(predictionChoiceText(multi, ["0", "2"], playoffs)).toBe("甲 + 丙");
    expect(predictionDetail(multi, playoffs)).toBe("多选 · 甲、乙、丙");
    const boolSpec = { ...base, selection: "boolean" as const, options: ["是", "否"] };
    expect(isBooleanChoice(boolSpec)).toBe(true);
    expect(predictionChoiceText(boolSpec, "1", playoffs)).toBe("否");
    expect(predictionDetail(boolSpec, playoffs)).toBe("判断 · 是 / 否");
    expect(isFinalChampion({ kind: "champion", stageId: "p" }, playoffs.view.stages)).toBe(true);
    expect(isFinalChampion({ kind: "champion", stageId: "a" }, playoffs.view.stages)).toBe(false);
    expect(predictionDetail({ kind: "champion", stageId: "p" }, playoffs)).toBe("选出最终冠军");
  });

  it("局分写明谁胜，一局的写分差", () => {
    const match = playoffs.view.matches.find(({ entrantIds }) => entrantIds.length === 2)!;
    const [first, second] = match.entrantIds.map((id) => playoffs.entrants.get(id)!.name);
    const spec = { kind: "score", matchId: match.id, margin: 6 } as const;
    expect(predictionOption(spec, "2-1", playoffs)).toBe(`2 : 1 ${first}胜`);
    expect(predictionOption(spec, "0-2", playoffs)).toBe(`0 : 2 ${second}胜`);
    expect(predictionOption(spec, "wide2", playoffs)).toContain(`${second} 赢 6 分以上`);
  });

  it("只有没有下一个阶段的头名才叫夺冠", () => {
    const title = (stageId: string) => predictionTitle({ kind: "champion", stageId }, playoffs);
    expect(title("p")).toContain("夺冠");
    expect(title("a")).not.toContain("夺冠");
  });

  it("猜高低的写出界线，比率带百分号", () => {
    const [player] = playoffs.view.players;
    const spec = {
      kind: "totalLine",
      metric: "hitRate",
      memberId: player!.id,
      line: 40.5,
    } as const;
    expect(predictionOption(spec, "over", playoffs)).toBe("高于 40.5%");
    expect(predictionDetail(spec, playoffs)).toContain("低于 40.5%");
  });
});

describe("推荐开哪几项", () => {
  it("打完的阶段没有可猜的", () => {
    expect(stagePredictions("a", playoffs)).toEqual([]);
  });

  it("前面的阶段正有人在打，就先不猜谁夺冠：服务端也开不了", () => {
    const { view, entrants } = playoffs;
    const upstream = view.stages.find(({ id }) => id === "a")!;
    const during = (nodeIds: readonly string[]) => ({
      entrants,
      view: {
        ...view,
        matches: view.matches.map((match) => ({
          ...match,
          status: nodeIds.includes(match.nodeId!) ? ("live" as const) : ("done" as const),
        })),
      },
    });
    expect(kinds(stagePredictions("p", during([])))).toContain("champion");
    const [node] = upstream.nodes;
    expect(kinds(stagePredictions("p", during([node!.id])))).not.toContain("champion");
  });

  it("赛事结束后只剩约在后面的对局能猜", () => {
    const { view, entrants } = contextOf("signup");
    // 选手多到一项里列不下时本来就不推荐整届的，这里只留几名。
    const open = { entrants, view: { ...view, players: view.players.slice(0, 6) } };
    const finished = { entrants, view: { ...open.view, phase: "finished" as const } };
    expect(totalPredictions(open)).not.toEqual([]);
    for (const { id } of view.stages) expect(stagePredictions(id, finished)).toEqual([]);
    expect(totalPredictions(finished)).toEqual([]);
  });

  it("一对一猜胜负、比分、题数与选手；开打之后不再推荐", () => {
    const { view } = playoffs;
    const waiting = view.matches.find(
      ({ status, entrantIds, exhibition }) =>
        status === "waiting" && entrantIds.length === 2 && exhibition
    )!;
    expect(kinds(matchPredictions(waiting.id, playoffs))).toEqual(
      expect.arrayContaining(["winner", "score", "statTop"])
    );
    const side = waiting.exhibition!.sides[0]!;
    const sub = {
      originalId: side.memberIds[0]!,
      originalLabel: "原选手",
      memberId: "temp",
      label: "外援",
      entrantId: side.id,
    };
    const next = { ...view, matches: [{ ...waiting, substitutions: [sub] }] };
    const specs = matchPredictions(waiting.id, { ...playoffs, view: next });
    expect(specs).toContainEqual(
      expect.objectContaining({ kind: "statLine", memberId: sub.memberId })
    );
    expect(specs).toContainEqual(
      expect.objectContaining({
        kind: "statTop",
        memberIds: [
          sub.memberId,
          ...waiting.exhibition!.sides.flatMap((entry) => entry.memberIds).slice(1),
        ],
      })
    );
    const live = view.matches.find(({ status }) => status === "live")!;
    expect(matchPredictions(live.id, playoffs)).toEqual([]);
  });

  it("同一件事不论线画在哪里都算开过", () => {
    const line = (value: number) => predictionKey({ kind: "questions", matchId: "m", line: value });
    expect(line(9.5)).toBe(line(12.5));
    expect(predictionKey({ kind: "winner", matchId: "m" })).not.toBe(line(9.5));
  });

  it("有对局正在打时不推荐整个赛事的", () => {
    expect(totalPredictions(playoffs)).toEqual([]);
    const { view, entrants } = playoffs;
    const players = view.players.slice(0, 6);
    expect(
      totalPredictions({ entrants, view: { ...view, players, matches: [] } })[0]
    ).toMatchObject({
      memberIds: players.map(({ id }) => id),
    });
  });

  it("题数按规则估：打得越久题越多", () => {
    const { rules } = playoffs.view;
    const race = {
      ...rules,
      scoring: {
        ...CEE_TOURNAMENT_SCORING,
        win: { mode: "matchPoint", target: 30, clinch: false } as const,
      },
    };
    const once = expectedQuestions(race, 1);
    expect(once).toBeGreaterThan(10);
    expect(expectedQuestions(race, 3)).toBeGreaterThan(once * 2);
    const fixed = {
      ...rules,
      scoring: { ...CEE_TOURNAMENT_SCORING, win: { mode: "questions", count: 15 } as const },
    };
    expect(expectedQuestions(fixed, 1)).toBe(15);
  });
});

it("推荐按组列出，已经开过的不再推荐", () => {
  const { view } = tournamentScene("league", "manager");
  const context = { view, entrants: tournamentEntrants(view) };
  const groups = suggestedPredictions(context, new Set());
  const waiting = view.matches.filter(({ begun }) => !begun);
  expect(
    groups
      .slice(0, waiting.length)
      .map(({ key }) => key)
      .sort()
  ).toEqual(waiting.map(({ id }) => id).sort());
  const [first] = groups;
  const known = new Set(first!.specs.map(predictionKey));
  expect(suggestedPredictions(context, known).some(({ key }) => key === first!.key)).toBe(false);
});

describe("什么时候截止", () => {
  const AT = new Date(2026, 11, 24, 12, 31).getTime();
  const winner = { kind: "winner", matchId: "m" } as const;
  const text = (spec: CEETournamentBetSpec, closesAt: number | null, now = AT - 60 * 60_000) =>
    closingText({ spec, closesAt }, now);

  it("跟着对局走的说开打就截止，预定的时刻只是预计", () => {
    expect(text(winner, AT)).toBe("开打就截止，预定 12:31");
    expect(text(winner, AT, AT + 60_000)).toBe("开打就截止，还没开始");
    expect(text({ kind: "champion", stageId: "p" }, AT)).toBe("第一场开打就截止，预定 12:31");
    expect(text({ kind: "champion", stageId: "p" }, null)).toBe("第一场开打就截止");
  });

  const custom = { kind: "custom" as const, title: "会吗", options: ["会", "不会"], closeAt: AT };
  it("主办方自己出的题到点就截止", () => {
    expect(text(custom, AT)).toBe("今天 12:31 截止");
  });

  it("还有多久：跟着对局走的只说大概，过了预定的时间随时会开打；一小时内写得醒目", () => {
    const HOUR = 3_600_000;
    const wait = (spec: CEETournamentBetSpec, closesAt: number | null, now: number) =>
      closingWait({ spec, closesAt }, now);
    expect(wait(winner, AT, AT - 26 * HOUR)).toEqual({ text: "约 1 天 2 小时后截止", soon: false });
    expect(wait(winner, AT, AT - HOUR / 4)).toEqual({ text: "约 15 分钟后截止", soon: true });
    expect(wait(winner, AT, AT + 1)).toEqual({ text: "随时会截止", soon: true });
    expect(wait(winner, null, AT)).toEqual({ text: "时间待定", soon: false });
    expect(wait(custom, AT, AT - HOUR / 4)).toEqual({ text: "还有 15 分钟截止", soon: true });
  });
});

describe("猜的对局已经删掉了", () => {
  const cancelled = {
    place: "淘汰赛 · 半决赛第 1 场",
    names: [
      { id: "a", name: "林间" },
      { id: "b", name: "海边" },
    ],
  };
  const context: PredictionContext = { ...playoffs, cancelled };

  it("标题、地点与选项仍写得出当时的名字", () => {
    const winner = { kind: "winner", matchId: "gone" } as const;
    expect(predictionPlace(winner, context)).toBe("淘汰赛 · 半决赛第 1 场");
    expect(predictionOption(winner, "b", context)).toBe("海边");
    expect(predictionOption({ kind: "score", matchId: "gone", margin: 6 }, "0-2", context)).toBe(
      "0 : 2 海边胜"
    );
  });
});
