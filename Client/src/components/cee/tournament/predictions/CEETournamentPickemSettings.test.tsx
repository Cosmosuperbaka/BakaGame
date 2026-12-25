import { manage, sent } from "@/test/TournamentManageKit";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type {
  CEETournamentPickem,
  CEETournamentPredictionsView,
  CEETournamentView,
} from "@bakagame/shared";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentStore } from "@/stores/UseCEETournamentStore";
import {
  panelScene,
  type PanelMoment,
  type TournamentMoment,
} from "@/stories/fixtures/CEETournament";

/** 打开管理页的赛事通行证设置；`panel` 为 null 表示这个赛事还没开赛事通行证。 */
async function settings(
  moment: TournamentMoment,
  panel: PanelMoment | null,
  alter?: (view: CEETournamentView) => CEETournamentView,
  held: (data: CEETournamentPredictionsView) => CEETournamentPredictionsView = (data) => data
) {
  const view = await manage(moment, "predictions", alter);
  const { predictions } = panelScene(panel ?? "betting");
  const data = held(panel ? predictions : { ...predictions, coin: null, predictions: [] });
  act(() => useCEETournamentStore.setState({ predictions: data }));
  await userEvent.click(screen.getByRole("tab", { name: /赛事通行证/ }));
  return { view, data };
}
const power = () => screen.getByRole("switch", { name: /开赛事通行证/ });
const toggle = (stage: string) => screen.getByRole("switch", { name: new RegExp(`^${stage}`) });
const fields = (stage: string) => within(screen.getByRole("group", { name: stage }));
const more = (stage: string, label: string) =>
  userEvent.click(fields(stage).getByRole("button", { name: `增加${label}` }));
const fewer = (stage: string, label: string) =>
  userEvent.click(fields(stage).getByRole("button", { name: `减少${label}` }));
const amount = (stage: string, label: string) =>
  fields(stage).getByRole("spinbutton", { name: label });
const tiers = () =>
  screen
    .getAllByRole("spinbutton", { name: /^升到/ })
    .map((input) => (input as HTMLInputElement).value);
const save = () => screen.getByRole("button", { name: "保存赛事通行证" });
const saved = () =>
  sent("cee.tournament.pickem") as Array<{ revision: number; pickem: CEETournamentPickem | null }>;
/** 还没开打的赛事：阶段都能改。 */
const unbegun = (view: CEETournamentView) => ({ ...view, matches: [] });
/** 参加竞猜的只剩前几个阶段，升级线是给定的那几级。 */
const only = (count: number, tiers: number[]) => (data: CEETournamentPredictionsView) => ({
  ...data,
  coin: { tiers },
  predictions: data.predictions.filter(({ spec }) => spec.kind === "pickem").slice(0, count),
});

describe("开赛事通行证", () => {
  it("打开开关就照赛制排好，保存的就是看到的；存完说一声", async () => {
    const { view, data } = await settings("signup", null);
    const showToast = vi.fn();
    useCEEStore.setState({ showToast });
    expect(screen.queryByRole("group")).toBeNull();
    await userEvent.click(power());
    // 小组赛四进二，淘汰赛八方猜四强。
    expect(amount("小组赛 A", "出线几方")).toHaveValue("2");
    expect(amount("淘汰赛", "出线几方")).toHaveValue("4");
    expect(fields("淘汰赛").queryByRole("spinbutton", { name: "其中全胜" })).toBeNull();
    await more("淘汰赛", "猜对几个算过");
    await userEvent.click(save());
    const [payload] = saved();
    expect(payload).toMatchObject({ tournamentId: view.id, revision: data.revision });
    const stage = (name: string) => view.stages.find((entry) => entry.name === name)!.id;
    expect(payload!.pickem!.stages).toEqual(
      expect.arrayContaining([
        { stageId: stage("小组赛 A"), cut: 2, perfect: 0, winless: 0, pass: 1 },
        { stageId: stage("淘汰赛"), cut: 4, perfect: 0, winless: 0, pass: 3 },
      ])
    );
    expect(payload!.pickem!.tiers.map(String)).toEqual(tiers());
    await waitFor(() => expect(showToast).toHaveBeenCalledWith("赛事通行证已保存", "success"));
  });

  it("去掉一个阶段，没动过的升级线跟着重排；一个都不剩就存不了", async () => {
    await settings("major", null, unbegun);
    await userEvent.click(power());
    expect(tiers()).toEqual(["1", "2"]);
    await userEvent.click(toggle("八强"));
    expect(tiers()).toEqual(["1"]);
    await userEvent.click(toggle("瑞士轮"));
    expect(screen.getByText("至少放一个阶段")).toBeInTheDocument();
    expect(save()).toBeDisabled();
  });

  it("没保存时玩法与页签旁边都有记号，放弃修改就没了", async () => {
    await settings("signup", null);
    const marked = () => screen.queryAllByText("有修改还没保存").length;
    const before = marked();
    await userEvent.click(power());
    expect(marked()).toBeGreaterThan(before);
    await userEvent.click(screen.getByRole("button", { name: "放弃修改" }));
    const confirm = within(await screen.findByRole("dialog", { name: "放弃这些修改？" }));
    await userEvent.click(confirm.getByRole("button", { name: "放弃修改" }));
    await waitFor(() => expect(power()).not.toBeChecked());
    expect(marked()).toBe(before);
  });

  it("还没有赛制：先看 Bakabet 那一页；翻过来说明先去排赛制，点了就到", async () => {
    const view = await manage("signup", "predictions", (own) => ({
      ...own,
      stages: [],
      matches: [],
    }));
    const { predictions } = panelScene("betting");
    act(() =>
      useCEETournamentStore.setState({
        predictions: { ...predictions, coin: null, predictions: [] },
      })
    );
    expect(view.stages).toEqual([]);
    expect(screen.getByRole("tab", { name: /Bakabet/ })).toHaveAttribute("aria-selected", "true");
    await userEvent.click(screen.getByRole("tab", { name: /赛事通行证/ }));
    expect(screen.queryByRole("switch", { name: /开赛事通行证/ })).toBeNull();
    await userEvent.click(screen.getByRole("link", { name: "去看赛制" }));
    expect(screen.getByRole("tab", { name: /赛制/ })).toHaveAttribute("aria-selected", "true");
  });
});

describe("已经开着的", () => {
  it("改了名额：提醒挑好的人要重新挑，和实际出线的不一样也说一声；全胜压到填得下", async () => {
    const { data } = await settings("major", "pickemOpen", unbegun);
    const backers = data.predictions.find(
      ({ spec }) => spec.kind === "pickem" && spec.stageId === "m"
    )!.backers;
    expect(backers).toBeGreaterThan(0);
    expect(screen.queryByText(/要重新挑/)).toBeNull();
    await more("瑞士轮", "猜对几个算过");
    // 只改及格线，挑好的都还作数。
    expect(screen.queryByText(/要重新挑/)).toBeNull();
    await fewer("瑞士轮", "出线几方");
    expect(screen.getByText(`名额变了，已经挑好的 ${backers} 人要重新挑。`)).toBeInTheDocument();
    expect(
      screen.getByText("这个阶段实际出线 8 方，这样设的话按前 7 名算猜对。")
    ).toBeInTheDocument();
    for (let cut = 7; cut > 1; cut--) await fewer("瑞士轮", "出线几方");
    expect(amount("瑞士轮", "其中全胜")).toHaveValue("1");
    expect(fields("瑞士轮").getByRole("button", { name: "减少出线几方" })).toBeDisabled();
  });

  it("去掉有人挑过的阶段、整个关掉，都先说清楚挑好的会清掉", async () => {
    const { data } = await settings("major", "pickemOpen", unbegun);
    await userEvent.click(toggle("瑞士轮"));
    expect(screen.getByText(/^去掉之后，\d+ 人挑好的会清掉。$/)).toBeInTheDocument();
    await userEvent.click(power());
    expect(screen.getByText("关掉之后，大家挑好的都会清掉。")).toBeInTheDocument();
    await userEvent.click(save());
    expect(saved()).toEqual([expect.objectContaining({ revision: data.revision, pickem: null })]);
  });

  it("有阶段开打之后不能关、升级线不能动，阶段不能少到升不满；没开打的还能改", async () => {
    await settings("major", "pickem");
    expect(power()).toBeDisabled();
    expect(toggle("瑞士轮")).toBeDisabled();
    expect(amount("瑞士轮", "出线几方")).toBeDisabled();
    for (const input of screen.getAllByRole("spinbutton", { name: /^升到/ }))
      expect(input).toBeDisabled();
    expect(toggle("八强")).toBeDisabled();
    expect(screen.getByText("8 方参加；升到金币要过 2 个阶段，不能再少")).toBeInTheDocument();
    await more("八强", "猜对几个算过");
    await userEvent.click(save());
    expect(saved()[0]!.pickem!.stages.at(-1)).toMatchObject({ cut: 4, pass: 3 });
  });

  it("有阶段开打之后还能再放一个阶段进来，升级线照旧", async () => {
    await settings("major", "pickem", undefined, only(1, [1]));
    expect(toggle("八强")).not.toBeChecked();
    await userEvent.click(toggle("八强"));
    expect(tiers()).toEqual(["1"]);
    // 刚放进来、还没存的，可以再拿掉。
    expect(toggle("八强")).toBeEnabled();
    await userEvent.click(save());
    expect(saved()[0]!.pickem).toMatchObject({ tiers: [1], stages: [{}, { cut: 4 }] });
  });

  it("改赛制去掉过阶段：升级线压到够得着，改别的也存得下", async () => {
    await settings("major", "pickemOpen", unbegun, only(1, [1, 2]));
    expect(tiers()).toEqual(["1"]);
    await more("瑞士轮", "猜对几个算过");
    await userEvent.click(save());
    expect(saved()[0]!.pickem).toMatchObject({ tiers: [1], stages: [{ pass: 6 }] });
  });

  it("阶段全被去掉了：页签上说要重新放，设置里说至少放一个", async () => {
    await settings("major", "pickemOpen", unbegun, only(0, [1, 2]));
    expect(screen.getByRole("tab", { name: /赛事通行证/ })).toHaveTextContent("要重新放阶段");
    expect(screen.getByText("至少放一个阶段")).toBeInTheDocument();
  });

  it("升级线一级比一级高：碰到上一级或下一级就停", async () => {
    await settings("major", "pickemOpen", unbegun);
    const step = (coin: string, verb: string) =>
      screen.getByRole("button", { name: new RegExp(`^${verb}升到${coin}`) });
    // 两个阶段两级：银币一个、金币两个，谁也动不了。
    expect(tiers()).toEqual(["1", "2"]);
    expect(step("银币", "增加")).toBeDisabled();
    expect(step("金币", "减少")).toBeDisabled();
    expect(step("金币", "增加")).toBeDisabled();
  });
});
