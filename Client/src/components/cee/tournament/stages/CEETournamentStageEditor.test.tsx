import { manage, sent } from "@/test/TournamentManageKit";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CEETournamentStage } from "@bakagame/shared";

const chart = () => within(screen.getByRole("region", { name: "正在编辑的赛制图" }));
const press = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));
const openStage = (name: string) =>
  userEvent.click(chart().getByRole("button", { name: new RegExp(`^${name}`) }));
/** 图上各张卡叫什么，末尾那张虚线的「新阶段」不算。 */
const names = () =>
  chart()
    .getAllByRole("button", { name: /后面接一个阶段$/ })
    .map((button) => /「(.+)」/.exec(button.getAttribute("aria-label")!)![1]);
/** 保存，得到发出去的整张赛制图。 */
async function save(): Promise<CEETournamentStage[]> {
  await press("保存赛制");
  return sent("cee.tournament.stages").at(-1)!.stages;
}

describe("从常见赛制开始", () => {
  const blank = () => manage("signup", "format", (view) => ({ ...view, stages: [] }));

  it("人数照名单来；凑不起来的写明至少几方，点不了", async () => {
    const view = await blank();
    const size = screen.getByRole("spinbutton", { name: "有多少方" });
    expect(size).toHaveValue(String(view.teams.length));
    await userEvent.click(screen.getByRole("radio", { name: "选手" }));
    expect(size).toHaveValue(String(view.players.length));
    await userEvent.clear(size);
    await userEvent.type(size, "3{Enter}");
    expect(screen.getByRole("button", { name: /^双败淘汰.*至少要 4 方$/ })).toBeDisabled();
    await press(/^单败淘汰/);
    expect(await save()).toEqual([
      expect.objectContaining({
        unit: "solo",
        entries: [{ kind: "seeds", count: 3, entrantIds: [] }],
        format: expect.objectContaining({ kind: "single", thirdPlace: false }),
      }),
    ]);
  });

  it("都不合适就从头搭，先给一个空阶段", async () => {
    await blank();
    await press("都不合适，自己从头搭");
    expect(await screen.findByDisplayValue("正赛")).toBeInTheDocument();
    expect(names()).toEqual(["正赛"]);
  });

  it("已经排了一半的也能整张换掉：编号不与存着的重复，按 Ctrl+Z 能退回来", async () => {
    const view = await manage("signup", "format");
    const before = names();
    await press("换成常见赛制");
    const dialog = within(await screen.findByRole("dialog", { name: "换成常见赛制" }));
    await userEvent.click(dialog.getByRole("button", { name: /^小组赛 \+ 淘汰赛/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const swapped = ["分组", "小组赛 A", "小组赛 B", "淘汰赛"];
    expect(before).not.toEqual(swapped);
    expect(names()).toEqual(swapped);
    const saved = new Set(view.stages.map(({ id }) => id));
    expect((await save()).filter(({ id }) => saved.has(id))).toEqual([]);
    await userEvent.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(names()).toEqual(before));
    await userEvent.keyboard("{Control>}y{/Control}");
    await waitFor(() => expect(names()).toEqual(swapped));
  });

  it("正在写名字时，Ctrl+Z 归输入框自己", async () => {
    await manage("signup", "format");
    await press(/^新阶段$/);
    const name = await screen.findByDisplayValue("正赛");
    await userEvent.type(name, "！{Control>}z{/Control}");
    expect(names()).toContain("正赛！");
  });
});

describe("加、复制与删除", () => {
  it("点「新阶段」另起一条赛程，点卡片右边的加号接在它后面", async () => {
    await manage("signup", "format");
    await press(/^新阶段$/);
    expect(await screen.findByDisplayValue("正赛")).toBeInTheDocument();
    await press("在「正赛」后面接一个阶段");
    await screen.findByRole("group", { name: "从「正赛」接走哪几名" });
    const [fresh, next] = (await save()).slice(-2);
    expect(fresh!.entries).toEqual([{ kind: "seeds", count: 8, entrantIds: [] }]);
    expect(next!.entries).toEqual([
      { kind: "ranks", stageId: fresh!.id, ranks: expect.any(Array) },
    ]);
  });

  it("复制出的同级阶段打法一样，名字接着编号，也接到同一个去处", async () => {
    await manage("signup", "format");
    await openStage("小组赛 B");
    await screen.findByDisplayValue("小组赛 B");
    await press("复制成同级阶段");
    expect(await screen.findByDisplayValue("小组赛 C")).toBeInTheDocument();
    const stages = await save();
    const [origin, copy] = ["小组赛 B", "小组赛 C"].map((name) =>
      stages.find((stage) => stage.name === name)!
    );
    expect(copy!.format).toEqual(origin!.format);
    expect(copy!.entries).toEqual([{ kind: "seeds", count: 4, entrantIds: [] }]);
    const { entries } = stages.find(({ name }) => name === "淘汰赛")!;
    expect(entries.map((entry) => "stageId" in entry && entry.stageId)).toEqual([
      "a",
      "b",
      copy!.id,
    ]);
  });

  it("删掉一个阶段，接着它的那条来源一起断开", async () => {
    await manage("signup", "format");
    await openStage("小组赛 B");
    await screen.findByDisplayValue("小组赛 B");
    await press("删除");
    await waitFor(() => expect(names()).not.toContain("小组赛 B"));
    const { entries } = (await save()).find(({ name }) => name === "淘汰赛")!;
    expect(entries).toEqual([expect.objectContaining({ kind: "ranks", stageId: "a" })]);
  });

  it("排过对局的阶段锁住赛制：没有删除，改不了怎么打，名字还能改", async () => {
    await manage("groups", "format");
    await openStage("小组赛 B");
    await userEvent.type(await screen.findByDisplayValue("小组赛 B"), " 组");
    expect(screen.getByText(/赛程已经定下，只能改阶段的名字和规则/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "删除" })).toBeNull();
    expect(screen.queryByRole("button", { name: "换成常见赛制" })).toBeNull();
    expect(screen.getByRole("group", { name: "赛制" })).toBeDisabled();
    expect((await save()).map(({ name }) => name)).toContain("小组赛 B 组");
  });
});

describe("按住加号拖线", () => {
  /** 指针底下是什么；jsdom 不排版，由用例说了算。 */
  let under: Element | null = null;
  beforeEach(() => {
    under = null;
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn(() => 1)
    );
    Object.assign(document, { elementsFromPoint: () => (under ? [under] : []) });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(document, "elementsFromPoint");
  });
  const cardOf = (name: string) =>
    chart()
      .getByRole("button", { name: new RegExp(`^${name}`) })
      .closest("[data-stage]");
  const plus = (name: string) =>
    screen.getByRole("button", { name: `在「${name}」后面接一个阶段` });
  /** 从一张卡的加号按下，横着拖 `by` 像素；停的地方是哪张卡由 `to` 指定。 */
  function pull(from: string, to: string | null, by = 200) {
    const handle = plus(from);
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 100, clientY: 100 });
    under = to === null ? null : cardOf(to);
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 100 + by, clientY: 100 });
    return handle;
  }
  /** 松手；拖完之后浏览器还会补一次点击。 */
  const drop = (handle: HTMLElement) => {
    fireEvent.pointerUp(handle, { pointerId: 1 });
    fireEvent.click(handle);
  };
  const untouched = () => expect(screen.getByRole("button", { name: "撤销" })).toBeDisabled();

  it("拖到能接的卡上松手就接过去，并打开它的来源", async () => {
    await manage("signup", "format");
    drop(pull("小组赛 A", "小组赛 B"));
    expect(
      await screen.findByRole("group", { name: "从「小组赛 A」接走哪几名" })
    ).toBeInTheDocument();
    expect(screen.getByDisplayValue("小组赛 B")).toBeInTheDocument();
    expect(names()).toHaveLength(4);
  });

  it("停在接不了的卡上写出原因，松手什么都不变", async () => {
    await manage("signup", "format");
    const handle = pull("个人混战赛", "淘汰赛");
    expect(await screen.findByText("参赛单位不同，不能相连")).toBeInTheDocument();
    drop(handle);
    untouched();
  });

  it("拖到「新阶段」上松手，接一个新的", async () => {
    await manage("signup", "format");
    drop(pull("个人混战赛", "新阶段"));
    expect(
      await screen.findByRole("group", { name: "从「个人混战赛」接走哪几名" })
    ).toBeInTheDocument();
    expect(names()).toHaveLength(5);
  });

  it("拖到一半按 Esc 作废，这时松手不会接过去", async () => {
    await manage("signup", "format");
    const handle = pull("小组赛 A", "小组赛 B");
    fireEvent.keyDown(handle, { key: "Escape" });
    drop(handle);
    untouched();
  });

  it("几乎没挪动的算点了一下：在后面接一个新的", async () => {
    await manage("signup", "format");
    drop(pull("个人混战赛", "淘汰赛", 2));
    expect(
      await screen.findByRole("group", { name: "从「个人混战赛」接走哪几名" })
    ).toBeInTheDocument();
  });

  it("拖到画布的边上，图自己往那边滚，一直滚到离开边上为止", async () => {
    await manage("signup", "format");
    const canvas = screen.getByRole("region", { name: "正在编辑的赛制图" });
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 400));
    canvas.scrollLeft = 100;
    const handle = pull("小组赛 A", null, 690);
    const first = canvas.scrollLeft;
    expect(first).toBeGreaterThan(100);
    // 停着不动时由下一帧接着滚。
    const [next] = vi.mocked(requestAnimationFrame).mock.calls.at(-1)!;
    act(() => next(0));
    expect(canvas.scrollLeft).toBeGreaterThan(first);
    const right = canvas.scrollLeft;
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 10, clientY: 100 });
    const back = canvas.scrollLeft;
    expect(back).toBeLessThan(right);
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 400, clientY: 100 });
    expect(canvas.scrollLeft).toBe(back);
    drop(handle);
    untouched();
  });
});
