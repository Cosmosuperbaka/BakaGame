import { manage, sent } from "@/test/TournamentManageKit";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type {
  CEETournamentMatchRules,
  CEETournamentRuleOverrides,
  CEETournamentScoring,
} from "@bakagame/shared";
import { CEE_TOURNAMENT_CLUES, CEE_TOURNAMENT_SCORING } from "@bakagame/shared/values";

/** 打开赛事规则页；得分与胜负换成缺省的一套，另外改哪几项由 `scoring` 说。 */
const open = (scoring: Partial<CEETournamentScoring> = {}) =>
  manage("signup", "rules", (view) => ({
    ...view,
    rules: { ...view.rules, scoring: { ...CEE_TOURNAMENT_SCORING, ...scoring } },
  }));
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));
const flip = (name: string) => userEvent.click(screen.getByRole("switch", { name }));
const choose = (label: string, option: string) =>
  userEvent.click(
    within(screen.getByRole("radiogroup", { name: label })).getByRole("radio", { name: option })
  );
const value = (name: RegExp) => screen.getByRole("spinbutton", { name });
/** 保存，得到发出去的规则。 */
async function save(): Promise<CEETournamentMatchRules> {
  await press("保存规则");
  return sent("cee.tournament.rules").at(-1)!.rules;
}

describe("得分与胜负", () => {
  it("三种获胜条件来回切换，各自填过的数都还在", async () => {
    await open({ win: { mode: "matchPoint", target: 12, clinch: true } });
    await press("增加赛点");
    await flip("到赛点后再猜中一题才算赢");
    await choose("获胜条件", "总计时");
    await press("增加总时长");
    await choose("获胜条件", "固定题数");
    await press("减少总题数");
    expect((await save()).scoring.win).toEqual({ mode: "questions", count: 14 });
    await choose("获胜条件", "赛点制");
    expect((await save()).scoring.win).toEqual({ mode: "matchPoint", target: 13, clinch: false });
    await choose("获胜条件", "总计时");
    expect((await save()).scoring.win).toEqual({ mode: "clock", minutes: 35 });
  });

  it("加时换成三回合制再换回来，约定的题数还在", async () => {
    await open({ overtime: { mode: "race", target: 4 } });
    await press("增加加时先到");
    await choose("打平后的加时", "三回合制");
    expect((await save()).scoring.overtime).toEqual({ mode: "mr3" });
    await choose("打平后的加时", "先到几题");
    expect((await save()).scoring.overtime).toEqual({ mode: "race", target: 5 });
  });

  it("关掉作品 BP 再打开，原来定的清空时机照旧", async () => {
    await open();
    await press("增加每隔几题清空");
    await flip("进加时就清空");
    await flip("换局就清空");
    const bans = { every: 1, onOvertime: false, betweenGames: true };
    expect((await save()).scoring.bans).toEqual(bans);
    await flip("作品 BP");
    expect((await save()).scoring.bans).toBeNull();
    await flip("作品 BP");
    expect((await save()).scoring.bans).toEqual(bans);
    await press("减少每隔几题清空");
    expect((await save()).scoring.bans).toEqual({ ...bans, every: null });
  });

  it("猜到同系列的分最多和猜中一样高", async () => {
    await open({ exactPoints: 3, franchisePoints: 2 });
    await press("增加猜到同系列");
    expect(screen.getByRole("button", { name: "增加猜到同系列" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "减少猜中答案" })).toBeDisabled();
    await press("增加猜中答案");
    expect((await save()).scoring).toMatchObject({ exactPoints: 4, franchisePoints: 3 });
  });
});

describe("线索与赛场", () => {
  it("线索去掉再加回来，次序不变；一项标签都不给时，不再问标签给几个", async () => {
    await open();
    const clues = within(screen.getByRole("group", { name: "线索" }));
    const toggle = (name: string) => userEvent.click(clues.getByRole("button", { name }));
    for (const { textContent, ariaPressed } of clues.getAllByRole("button"))
      if (ariaPressed === "false") await toggle(textContent!);
    await toggle("性别");
    await toggle("性别");
    await toggle("声优");
    expect((await save()).clues).toEqual(
      CEE_TOURNAMENT_CLUES.filter((clue) => clue !== "voiceActors")
    );
    expect(value(/^作品标签数/)).toBeInTheDocument();
    for (const name of ["作品标签", "角色标签", "游戏专属标签"]) await toggle(name);
    expect(screen.queryByRole("spinbutton", { name: /^作品标签数/ })).toBeNull();
  });

  it("锦标赛规则可开关血战模式并保存", async () => {
    const { rules } = await open();
    const initial = rules.settings.nonstopMode;
    await flip("血战模式");
    expect((await save()).settings.nonstopMode).toBe(!initial);
    await flip("血战模式");
    expect((await save()).settings.nonstopMode).toBe(initial);
  });

  it("主办方仍可推迟公开作答，公布答案不再单独设置", async () => {
    const { rules } = await open();
    await choose("观众看到作答", "本题结束后");
    expect(screen.getByText(/本题结束后再公开作答/)).toBeInTheDocument();
    await choose("观众看到作答", "实时");
    expect(screen.queryByRole("radiogroup", { name: "公布答案" })).toBeNull();
    expect(screen.getByText(/也看得到对手怎么猜/)).toBeInTheDocument();
    await flip("人齐自动开题");
    await flip("选手掉线时暂停");
    expect((await save()).flow).toEqual({
      spectate: "live",
      reveal: rules.flow.reveal,
      autoStart: !rules.flow.autoStart,
      pauseOnDisconnect: !rules.flow.pauseOnDisconnect,
    });
  });
});

describe("另有规定", () => {
  /** 赛制图上正在改的阶段存下来的规则。 */
  async function saveStage(name: string): Promise<CEETournamentRuleOverrides> {
    await press("保存赛制");
    const { stages } = sent("cee.tournament.stages").at(-1)!;
    return stages.find((stage: { name: string }) => stage.name === name)!.rules;
  }

  it("阶段打开一段就从赛事规则抄一份来改，关上又跟着赛事规则", async () => {
    const view = await manage("signup", "format");
    expect(screen.getByText(/^沿用赛事规则：猜中/)).toBeInTheDocument();
    await flip("得分与胜负");
    expect(screen.queryByText(/^沿用赛事规则：猜中/)).toBeNull();
    await press("增加猜中答案");
    const { scoring } = view.rules;
    expect(await saveStage("小组赛 A")).toEqual({
      scoring: { ...scoring, exactPoints: scoring.exactPoints + 1 },
    });
    await flip("得分与胜负");
    expect(screen.getByText(/^沿用赛事规则：猜中/)).toBeInTheDocument();
    expect(await saveStage("小组赛 A")).toEqual({});
  });

  it("规则页列出哪些阶段不一样，点名字直接去改那个阶段", async () => {
    await manage("signup", "rules");
    const special = within(screen.getByRole("complementary", { name: "另有规定的地方" }));
    await userEvent.click(special.getByRole("button", { name: "淘汰赛" }));
    expect(await screen.findByDisplayValue("淘汰赛")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "得分与胜负" })).toBeChecked();
  });
});
