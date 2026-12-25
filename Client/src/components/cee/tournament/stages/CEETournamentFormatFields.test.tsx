import { manage, sent } from "@/test/TournamentManageKit";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { CEETournamentFormat, CEETournamentStage } from "@bakagame/shared";
import { CEE_TOURNAMENT_FORMATS as FORMATS } from "@bakagame/shared/values";
import { chooseOption } from "@/test/ChooseOption";

/** 赛制图上只有一个阶段：这种赛制，几方直接参赛。 */
const open = (format: CEETournamentFormat, count = 8) =>
  manage("signup", "format", (view) => ({
    ...view,
    stages: view.stages.slice(0, 1).map((stage) => ({
      ...stage,
      unit: "solo",
      pairing: "seeded",
      rules: {},
      format,
      entries: [{ kind: "seeds", count, entrantIds: [] }],
    })),
  }));
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));
const choose = (label: string, option: string) =>
  userEvent.click(
    within(screen.getByRole("radiogroup", { name: label })).getByRole("radio", { name: option })
  );
/** 保存，得到发出去的整张赛制图。 */
async function save(): Promise<CEETournamentStage[]> {
  await press("保存赛制");
  return sent("cee.tournament.stages").at(-1)!.stages;
}
const savedFormat = async () => (await save())[0]!.format;

describe("淘汰赛", () => {
  it("平时与决赛的局数分开定，还能加一场季军赛", async () => {
    await open(FORMATS.single);
    await choose("每场局数（BO）", "5");
    await choose("决赛局数（BO）", "7");
    await userEvent.click(screen.getByRole("switch", { name: "季军赛" }));
    expect(await savedFormat()).toEqual({
      ...FORMATS.single,
      bestOf: 5,
      finalBestOf: 7,
      thirdPlace: true,
    });
  });

  it("不到四方的凑不出季军赛：原来开着的也显示成关，点不动", async () => {
    await open({ ...FORMATS.single, thirdPlace: true }, 3);
    const bronze = screen.getByRole("switch", { name: "季军赛" });
    expect(bronze).not.toBeChecked();
    expect(bronze).toBeDisabled();
    expect(screen.getByText(/至少四方才有/)).toBeInTheDocument();
  });

  it("只打到剩几强的不决冠军，决赛与季军赛的选项一起收起来", async () => {
    await open(FORMATS.single);
    await chooseOption(screen.getByRole("combobox", { name: "打到哪里为止" }), "打到剩 2 强");
    expect(screen.queryByRole("radiogroup", { name: "决赛局数（BO）" })).toBeNull();
    expect(screen.queryByRole("switch", { name: "季军赛" })).toBeNull();
    expect(await savedFormat()).toMatchObject({ kind: "single", until: 2 });
  });

  it("双败可以不重置决赛", async () => {
    await open(FORMATS.double);
    await userEvent.click(screen.getByRole("switch", { name: "重置决赛" }));
    expect(await savedFormat()).toEqual({ ...FORMATS.double, resetFinal: false });
  });
});

describe("瑞士轮", () => {
  it("几胜晋级、几负出局、定去留的场次打几局，各定各的", async () => {
    await open(FORMATS.swiss, 16);
    await press("减少几胜晋级");
    await press("增加几负出局");
    await choose("每场局数（BO）", "3");
    await choose("定去留的场次（BO）", "5");
    expect(await savedFormat()).toEqual({
      ...FORMATS.swiss,
      wins: 2,
      losses: 4,
      bestOf: 3,
      deciderBestOf: 5,
    });
  });

  it("混战里记胜的多了，记负的跟着让出来，加起来不超过一场的人数", async () => {
    await open({ ...FORMATS.swiss, size: 4, up: 2, down: 2 }, 16);
    expect(screen.queryByText("名次居中的，战绩不变。")).toBeNull();
    await press("增加每场前几名记一胜");
    expect(screen.getByRole("spinbutton", { name: "每场后几名记一负" })).toHaveValue("1");
    await press("增加每场后几名记一负");
    expect(screen.getByRole("spinbutton", { name: "每场前几名记一胜" })).toHaveValue("2");
    await press("减少每场前几名记一胜");
    expect(screen.getByText("名次居中的，战绩不变。")).toBeInTheDocument();
    expect(await savedFormat()).toMatchObject({ size: 4, up: 1, down: 2 });
  });
});

describe("循环赛", () => {
  it("一对一定交手几次、打几局，胜负各记几分；写错的数字不收", async () => {
    await open(FORMATS.league, 4);
    await press("增加每两方交手几次");
    await choose("每场局数（BO）", "3");
    const win = screen.getByRole("textbox", { name: "胜" });
    await userEvent.clear(win);
    await userEvent.type(win, "3{Enter}");
    const loss = screen.getByRole("textbox", { name: "负" });
    await userEvent.clear(loss);
    await userEvent.type(loss, "不知道");
    await userEvent.tab();
    expect(loss).toHaveValue("0");
    expect(await savedFormat()).toEqual({ ...FORMATS.league, legs: 2, bestOf: 3, points: [3, 0] });
  });

  it("混战按名次给分，说的是打几轮，没有局数可选", async () => {
    await open({ ...FORMATS.league, size: 4, points: [3, 2, 1, 0] });
    expect(screen.queryByRole("radiogroup", { name: "每场局数（BO）" })).toBeNull();
    await press("增加打几轮");
    const second = screen.getByRole("textbox", { name: "第 2 名" });
    await userEvent.clear(second);
    await userEvent.type(second, "1");
    await userEvent.tab();
    expect(await savedFormat()).toMatchObject({ legs: 2, points: [3, 1, 1, 0] });
  });
});

describe("分组", () => {
  it("写明每组几方；没人接走的组可以一次各开一个小组赛", async () => {
    await open(FORMATS.split);
    expect(screen.getByText("每组 4 方。")).toBeInTheDocument();
    await press("增加分成几组");
    expect(screen.getByText("每组 2 到 3 方。")).toBeInTheDocument();
    await press("给剩下的 3 组各开一个小组赛");
    expect(screen.queryByRole("button", { name: /各开一个小组赛/ })).toBeNull();
    const [split, ...groups] = await save();
    expect(split!.format).toEqual({ kind: "split", groups: 3 });
    expect(groups.map(({ entries }) => entries)).toEqual(
      [
        [1, 2, 3],
        [4, 5, 6],
        [7, 8],
      ].map((ranks) => [{ kind: "ranks", stageId: split!.id, ranks }])
    );
  });
});

describe("换赛制", () => {
  it("一对一加到三方就是混战：不再问打几局，改问每场前几名胜出", async () => {
    await open(FORMATS.single, 9);
    expect(screen.queryByRole("spinbutton", { name: "每场前几名胜出" })).toBeNull();
    await press("增加每场几方");
    expect(screen.getByText("3 方混战")).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "每场局数（BO）" })).toBeNull();
    expect(screen.getByRole("spinbutton", { name: "每场前几名胜出" })).toHaveValue("1");
    expect(await savedFormat()).toMatchObject({ kind: "single", size: 3, keep: 1 });
  });

  it("点另一种赛制的小图就换成它，说明跟着变", async () => {
    await open(FORMATS.single);
    expect(screen.getByText("输一场就出局。")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "双败" }));
    expect(screen.getByText("输了先掉进败者组，再输才出局。")).toBeInTheDocument();
    expect(await savedFormat()).toMatchObject({ kind: "double", size: 2 });
  });

  it("配对改成抽签，写明抽好就不能重抽", async () => {
    await open(FORMATS.swiss, 16);
    expect(screen.getByText(/每轮按战绩和种子自动配对/)).toBeInTheDocument();
    await choose("怎么配对", "抽签");
    expect(screen.getByText("每一轮开打前抽签，抽好就不能重抽。")).toBeInTheDocument();
    expect((await save())[0]).toMatchObject({ pairing: "draw" });
  });
});
