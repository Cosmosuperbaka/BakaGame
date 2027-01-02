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
    expect(screen.getByText(/每题独立。本方第一次猜错/)).toBeInTheDocument();
    await flip("进加时就清空");
    await flip("换局就清空");
    const bans = { every: 1, onOvertime: false, betweenGames: true };
    expect((await save()).scoring.bans).toEqual(bans);
    await flip("作品 BP");
    expect((await save()).scoring.bans).toBeNull();
    await flip("作品 BP");
    expect((await save()).scoring.bans).toEqual(bans);
    await press("减少每隔几题清空");
    expect(screen.getByText(/本方猜过的系列从下一题起锁定/)).toBeInTheDocument();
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

const bound = (name: "最低角色人气" | "最高角色人气") => screen.getByRole("textbox", { name });

describe("题目人气", () => {
  const limited = { min: 100, max: 500 };
  const withRange = (part: "rules" | "format") =>
    manage("signup", part, (view) => ({
      ...view,
      rules: {
        ...view.rules,
        settings: { ...view.rules.settings, answerMode: "random" },
        answerPopularity: limited,
      },
    }));

  it("两边可以分别留空，0 照样存；都清空就不写这一段", async () => {
    await open();
    await userEvent.type(bound("最低角色人气"), "0");
    expect((await save()).answerPopularity).toEqual({ min: 0, max: null });
    await userEvent.type(bound("最高角色人气"), "0");
    expect((await save()).answerPopularity).toEqual({ min: 0, max: 0 });
    await userEvent.clear(bound("最低角色人气"));
    expect((await save()).answerPopularity).toEqual({ min: null, max: 0 });
    await userEvent.clear(bound("最高角色人气"));
    expect(await save()).not.toHaveProperty("answerPopularity");
  });

  it.each(["600", "-1", "1.5", "abc"])("最低填「%s」时就地说明并拦住保存", async (text) => {
    await withRange("rules");
    await userEvent.clear(bound("最低角色人气"));
    await userEvent.type(bound("最低角色人气"), text);
    expect(bound("最低角色人气")).toHaveValue(text);
    expect(bound("最低角色人气")).toBeInvalid();
    expect(screen.getByRole("alert")).toHaveTextContent("人气");
    expect(screen.getByRole("button", { name: "保存规则" })).toBeDisabled();
    await userEvent.clear(bound("最低角色人气"));
    await userEvent.type(bound("最低角色人气"), "500");
    expect((await save()).answerPopularity).toEqual({ min: 500, max: 500 });
  });

  it("换成裁判出题再换回来，填过的区间还在", async () => {
    await withRange("rules");
    await choose("出题方式", "裁判出题");
    expect(bound("最低角色人气")).toHaveAccessibleDescription("由裁判出题时不起作用。");
    expect((await save()).answerPopularity).toEqual(limited);
    await choose("出题方式", "系统抽题");
    expect(bound("最低角色人气")).toHaveValue("100");
  });

  it("阶段清空两边是取消赛事的区间，关掉这一段才是沿用", async () => {
    await withRange("format");
    const saved = async () => {
      await press("保存赛制");
      const { stages } = sent("cee.tournament.stages").at(-1)!;
      return stages.find(({ name }: { name: string }) => name === "小组赛 A")!.rules;
    };
    expect(screen.getByText("沿用赛事规则：角色人气 100–500")).toBeInTheDocument();
    await flip("题目人气");
    expect(bound("最高角色人气")).toHaveValue("500");
    await userEvent.clear(bound("最低角色人气"));
    await userEvent.clear(bound("最高角色人气"));
    expect((await saved()).answerPopularity).toEqual({ min: null, max: null });
    expect(screen.getByRole("switch", { name: "题目人气" })).toBeChecked();
    await flip("题目人气");
    expect(await saved()).not.toHaveProperty("answerPopularity");
  });
});

describe("另有规定", () => {
  /** 通用规则关血战，淘汰赛沿用旧的题目设置，仍然开着。 */
  const withStageRules = () =>
    manage("signup", "rules", (view) => ({
      ...view,
      rules: { ...view.rules, settings: { ...view.rules.settings, nonstopMode: false } },
      stages: view.stages.map((stage) =>
        stage.name === "淘汰赛"
          ? {
              ...stage,
              rules: {
                ...stage.rules,
                settings: { ...view.rules.settings, nonstopMode: true },
              },
            }
          : stage
      ),
    }));
  const select = async (name: string, option: string) => {
    await userEvent.click(screen.getByRole("combobox", { name }));
    await userEvent.click(await screen.findByRole("option", { name: option }));
  };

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

  it("选来源只预览已存的血战状态，进入该阶段单独修改，通用草稿保留", async () => {
    const view = await withStageRules();
    expect(screen.getByText("正在编辑赛事通用规则")).toBeInTheDocument();
    await select("复制来源", "阶段 · 小组赛 A");
    expect(screen.getByText(/赛事通用 · 血战关闭/)).toBeInTheDocument();
    await select("复制来源", "阶段 · 淘汰赛");
    expect(screen.getByText(/阶段单独规定 · 血战开启/)).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "血战模式" })).not.toBeChecked();
    expect(screen.getByRole("button", { name: "保存规则" })).toBeDisabled();
    await press("增加猜中答案");
    await userEvent.click(screen.getByRole("link", { name: "编辑此阶段" }));
    expect(await screen.findByDisplayValue("淘汰赛")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "血战模式" })).toBeChecked();
    await flip("血战模式");
    expect((await saveStage("淘汰赛")).settings?.nonstopMode).toBe(false);
    expect(sent("cee.tournament.rules")).toHaveLength(0);
    await userEvent.click(screen.getByRole("tab", { name: /^规则/ }));
    const saved = await save();
    expect(saved.scoring.exactPoints).toBe(view.rules.scoring.exactPoints + 1);
    expect(saved.settings.nonstopMode).toBe(false);
  });

  it("复制前需要明确范围，切换来源清掉旧范围，只覆盖指定的一段", async () => {
    const view = await withStageRules();
    const copy = () => screen.getByRole("button", { name: "复制到通用规则" });
    expect(copy()).toBeDisabled();
    await select("复制来源", "阶段 · 小组赛 A");
    await select("复制范围", "全部规则");
    await select("复制来源", "阶段 · 淘汰赛");
    expect(copy()).toBeDisabled();
    await press("增加猜中答案");
    await select("复制范围", "题目");
    await userEvent.click(copy());
    expect(screen.getByRole("switch", { name: "血战模式" })).toBeChecked();
    expect(sent("cee.tournament.rules")).toHaveLength(0);
    const saved = await save();
    expect(saved.settings.nonstopMode).toBe(true);
    expect(saved.scoring.exactPoints).toBe(view.rules.scoring.exactPoints + 1);
    expect(sent("cee.tournament.stages")).toHaveLength(0);
  });
});
