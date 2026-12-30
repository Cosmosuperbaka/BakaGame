import { manage, sent } from "@/test/TournamentManageKit";
import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { CEETournamentStage, CEETournamentView } from "@bakagame/shared";
import type { TournamentMoment } from "@/stories/fixtures/CEETournament";

/** 在赛制图上点开叫这个名字的阶段。 */
async function show(stage: string) {
  const chart = within(screen.getByRole("region", { name: "正在编辑的赛制图" }));
  await userEvent.click(chart.getByRole("button", { name: new RegExp(`^${stage}`) }));
  await screen.findByDisplayValue(stage);
}
/** 打开赛制图，停在叫这个名字的阶段上；`alter` 改赛事本身。 */
async function open(
  moment: TournamentMoment,
  stage: string,
  alter?: (view: CEETournamentView) => CEETournamentView
) {
  const view = await manage(moment, "format", alter);
  await show(stage);
  return view;
}
const press = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));
/** 保存，得到叫这个名字的阶段发出去的样子。 */
async function save(name: string): Promise<CEETournamentStage> {
  await press("保存赛制");
  const { stages } = sent("cee.tournament.stages").at(-1)! as { stages: CEETournamentStage[] };
  return stages.find((stage) => stage.name === name)!;
}
const ranksFrom = (name: string) =>
  within(screen.getByRole("group", { name: `从「${name}」接走哪几名` }));
const rank = (name: string, nth: number) =>
  ranksFrom(name).getByRole("button", { name: `第 ${nth} 名` });

describe("从别的阶段接人", () => {
  it("点一名就接走，再点一次放回去；最后一名留着，要断开得点删除", async () => {
    await open("signup", "淘汰赛");
    for (const nth of [2, 3, 4]) await userEvent.click(rank("小组赛 A", nth));
    await userEvent.click(rank("小组赛 A", 1));
    expect(rank("小组赛 A", 1)).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(rank("小组赛 A", 3));
    expect((await save("淘汰赛")).entries).toEqual([
      { kind: "ranks", stageId: "a", ranks: [1, 3] },
      { kind: "ranks", stageId: "b", ranks: [1, 2, 3, 4] },
    ]);
  });

  it("鼠标按住划过去，一次改掉一串，划回来不会反悔", async () => {
    await open("signup", "淘汰赛");
    const mouse = { pointerType: "mouse", button: 0, buttons: 1 };
    fireEvent.pointerDown(rank("小组赛 A", 2), mouse);
    for (const nth of [3, 4, 3]) fireEvent.pointerEnter(rank("小组赛 A", nth), mouse);
    // 在另一枚上松手，点击落在外面那一层；之后只是经过的不算，用键盘照常能改。
    fireEvent.click(screen.getByRole("group", { name: "从「小组赛 A」接走哪几名" }));
    fireEvent.pointerEnter(rank("小组赛 A", 4), mouse);
    expect((await save("淘汰赛")).entries[0]).toMatchObject({ stageId: "a", ranks: [1] });
    rank("小组赛 A", 2).focus();
    await userEvent.keyboard("{Enter}");
    expect((await save("淘汰赛")).entries[0]).toMatchObject({ stageId: "a", ranks: [1, 2] });
  });

  it("点来源的名字，跳过去改那个阶段", async () => {
    await open("signup", "淘汰赛");
    await press("小组赛 B");
    expect(await screen.findByDisplayValue("小组赛 B")).toBeInTheDocument();
  });

  it("去掉一条来源后，那个阶段又列在可以接的里面，点一下接回来", async () => {
    await open("signup", "淘汰赛");
    const candidates = () => screen.getByText("再加一条来源").nextElementSibling as HTMLElement;
    expect(within(candidates()).queryByRole("button", { name: "小组赛 A" })).toBeNull();
    await press("不再从「小组赛 A」接人");
    expect(screen.queryByRole("group", { name: "从「小组赛 A」接走哪几名" })).toBeNull();
    await userEvent.click(within(candidates()).getByRole("button", { name: "小组赛 A" }));
    // 一负就出局的四方小组，晋级的是前两名。
    expect((await save("淘汰赛")).entries).toEqual([
      { kind: "ranks", stageId: "b", ranks: [1, 2, 3, 4] },
      { kind: "ranks", stageId: "a", ranks: [1, 2] },
    ]);
  });

  it("接走名次的阶段还能另外留直接参赛的名额，不要了再去掉", async () => {
    await open("signup", "淘汰赛");
    await press("直接参赛");
    expect(screen.getByRole("spinbutton", { name: /^直接参赛/ })).toHaveValue("2");
    await press("增加直接参赛");
    expect((await save("淘汰赛")).entries.at(-1)).toEqual({
      kind: "seeds",
      count: 3,
      entrantIds: [],
    });
    await press("不要直接参赛");
    expect((await save("淘汰赛")).entries.map(({ kind }) => kind)).toEqual(["ranks", "ranks"]);
  });

  it("接在分组后面的按整组挑；两组对调到一半时会送来同一方，说清楚并先不让存", async () => {
    await open("drawPlanned", "小组赛 A", (view) => ({ ...view, locked: false }));
    const groups = () => within(screen.getByRole("group", { name: "从「分组抽签」接走哪几组" }));
    const swap = async (give: string, take: RegExp) => {
      // 只剩这一组时放不掉，先接来另一组。
      await userEvent.click(groups().getByRole("button", { name: give }));
      expect(groups().getByRole("button", { name: give })).toHaveAttribute("aria-pressed", "true");
      await userEvent.click(groups().getByRole("button", { name: take }));
      await userEvent.click(groups().getByRole("button", { name: give }));
    };
    expect(
      groups()
        .getAllByRole("button")
        .map(({ textContent }) => textContent)
    ).toEqual(["第 1 组", "第 2 组（小组赛 B）", "第 3 组（小组赛 C）"]);
    await swap("第 1 组", /^第 3 组/);
    expect(screen.getByText("「小组赛 A」和「小组赛 C」可能送来同一方")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存赛制" })).toBeDisabled();
    await show("小组赛 C");
    await swap("第 3 组（小组赛 A）", /^第 1 组/);
    const ranks = { kind: "ranks", stageId: "d" };
    expect((await save("小组赛 A")).entries).toEqual([{ ...ranks, ranks: [9, 10, 11, 12] }]);
    expect((await save("小组赛 C")).entries).toEqual([{ ...ranks, ranks: [1, 2, 3, 4] }]);
  });

  it("一条来源可以开局带分，不带时不写进去；只分组的阶段没有这一项", async () => {
    await open("signup", "淘汰赛");
    const [more] = screen.getAllByRole("button", { name: "增加开局带分" });
    await userEvent.click(more!);
    await userEvent.click(more!);
    expect((await save("淘汰赛")).entries).toEqual([
      { kind: "ranks", stageId: "a", ranks: [1, 2, 3, 4], headStart: 2 },
      { kind: "ranks", stageId: "b", ranks: [1, 2, 3, 4] },
    ]);
    const [less] = screen.getAllByRole("button", { name: "减少开局带分" });
    await userEvent.click(less!);
    await userEvent.click(less!);
    expect((await save("淘汰赛")).entries[0]).not.toHaveProperty("headStart");
    await show("小组赛 A");
    expect(screen.getByRole("button", { name: "增加开局带分" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "分组" }));
    expect(screen.queryByRole("button", { name: "增加开局带分" })).toBeNull();
  });

  it("换参赛单位时，前后连着的几个阶段一起换", async () => {
    await open("signup", "小组赛 A");
    expect(screen.getByText("前后相连的 3 个阶段会一起换。")).toBeInTheDocument();
    await userEvent.click(
      within(screen.getByRole("radiogroup", { name: "参赛单位" })).getByRole("radio", {
        name: "选手",
      })
    );
    expect(await save("淘汰赛")).toMatchObject({ unit: "solo" });
    expect(await save("小组赛 A")).toMatchObject({
      unit: "solo",
      entries: [{ kind: "seeds", count: 4, entrantIds: [] }],
    });
  });
});

describe("直接参赛的种子", () => {
  /** 叫这个名字的阶段留这么多名额，一个都还没排。 */
  const emptied =
    (name: string, count: number) =>
    (view: CEETournamentView): CEETournamentView => ({
      ...view,
      stages: view.stages.map((stage) =>
        stage.name === name
          ? { ...stage, entries: [{ kind: "seeds", count, entrantIds: [] }] }
          : stage
      ),
    });
  const seedsOf = (stage: CEETournamentStage) =>
    stage.entries.flatMap((entry) => (entry.kind === "seeds" ? entry.entrantIds : []));

  it("可以逐个点进来，也可以照报名先后一次排满，再挪次序、移出一个", async () => {
    const view = await open("signup", "小组赛 A", emptied("小组赛 A", 4));
    const taken = new Set(view.stages.flatMap(({ entries }) => seedsOf({ entries } as never)));
    const [first, second, third, fourth] = view.teams.filter(({ id }) => !taken.has(id));
    expect(screen.getByText("还有 4 个名额没排人，开打前要排满。")).toBeInTheDocument();
    await press(third!.name);
    await press("按报名先后排满");
    expect(seedsOf(await save("小组赛 A"))).toEqual(
      [third, first, second, fourth].map((team) => team!.id)
    );
    screen.getByRole("button", { name: new RegExp(`^调整「${first!.name}」的次序`) }).focus();
    await userEvent.keyboard("{ArrowUp}");
    // 已经在最前面，再往上不动。
    screen.getByRole("button", { name: new RegExp(`^调整「${first!.name}」的次序`) }).focus();
    await userEvent.keyboard("{ArrowUp}");
    await press(`把「${fourth!.name}」移出种子`);
    expect(seedsOf(await save("小组赛 A"))).toEqual([first, third, second].map((team) => team!.id));
    await press("清空");
    expect(seedsOf(await save("小组赛 A"))).toEqual([]);
  });

  it("没排进来的比空名额多时，可以连名额一起加到放得下", async () => {
    const view = await open("signup", "个人混战赛");
    const before = view.stages.find(({ name }) => name === "个人混战赛")!;
    const waiting = view.players.length - seedsOf(before).length;
    expect(screen.queryByRole("button", { name: "按报名先后排满" })).toBeNull();
    await press(`全部排进来（${view.players.length}）`);
    const { entries } = await save("个人混战赛");
    expect(waiting).toBeGreaterThan(0);
    expect(entries).toEqual([
      expect.objectContaining({ kind: "seeds", count: view.players.length }),
    ]);
    expect(new Set(seedsOf({ entries } as never))).toEqual(
      new Set(view.players.map(({ id }) => id))
    );
  });

  it("打乱只换次序，一个不多一个不少", async () => {
    const view = await open("signup", "个人混战赛");
    const before = seedsOf(view.stages.find(({ name }) => name === "个人混战赛")!);
    await press("打乱");
    const stage = await save("个人混战赛");
    expect(seedsOf(stage).toSorted()).toEqual(before.toSorted());
  });

  it("人比名额多时，按报名先后排满就停", async () => {
    const view = await open("signup", "个人混战赛", emptied("个人混战赛", 8));
    expect(view.players.length).toBeGreaterThan(8);
    await press("按报名先后排满");
    expect((await save("个人混战赛")).entries).toEqual([
      { kind: "seeds", count: 8, entrantIds: view.players.slice(0, 8).map(({ id }) => id) },
    ]);
  });

  it("没排进来的人很多时，按名字找", async () => {
    const view = await open("signup", "个人混战赛", emptied("个人混战赛", 8));
    const wanted = view.players[5]!;
    await userEvent.type(screen.getByRole("textbox", { name: "按名字找选手" }), wanted.label);
    const found = view.players.filter(({ label }) => label.includes(wanted.label));
    for (const { label } of found) await press(label);
    expect(seedsOf(await save("个人混战赛"))).toEqual(found.map(({ id }) => id));
  });

  it("按名加入一人后剩十二人，清空搜索才收起输入框并显示其余选手", async () => {
    const view = await open("signup", "个人混战赛", (cup) => ({
      ...emptied("个人混战赛", 8)(cup),
      players: cup.players.slice(0, 13),
    }));
    const [first, second] = view.players;
    const search = screen.getByRole("textbox", { name: "按名字找选手" });
    await userEvent.type(search, first!.label);
    await press(first!.label);
    expect(search).toBeInTheDocument();
    expect(search).toHaveValue(first!.label);
    await userEvent.clear(search);
    expect(screen.queryByRole("textbox", { name: "按名字找选手" })).toBeNull();
    await press(second!.label);
    expect(seedsOf(await save("个人混战赛"))).toEqual([first!.id, second!.id]);
  });
});
