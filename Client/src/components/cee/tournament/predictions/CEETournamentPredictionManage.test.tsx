import { manage, send, sent } from "@/test/TournamentManageKit";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CEETournamentPredictionView, CEETournamentView } from "@bakagame/shared";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentStore } from "@/stores/UseCEETournamentStore";
import { panelScene, type PanelMoment } from "@/stories/fixtures/CEETournament";

type Prediction = CEETournamentPredictionView;

/** 打开管理页的「预测」里 Bakabet 那一页，推来某个时刻已经开了的几项；`alter` 改这几项。 */
async function predictions(
  moment: PanelMoment,
  alter: (list: Prediction[]) => Prediction[] = (list) => list,
  alterView?: (view: CEETournamentView) => CEETournamentView
) {
  const view = await manage("playoffs", "predictions", alterView);
  const { predictions: data } = panelScene(moment);
  const list = alter(data.predictions);
  act(() => useCEETournamentStore.setState({ predictions: { ...data, predictions: list } }));
  await userEvent.click(screen.getByRole("tab", { name: /Bakabet/ }));
  return { view, list };
}
const custom = (list: readonly Prediction[]) => list.find(({ spec }) => spec.kind === "custom")!;
const TITLE = "总决赛会不会打满五局";
const row = (title: string) => within(screen.getByText(title).closest("li")!);
const closed = () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

describe("已经开了的预测", () => {
  it("提前截止要先确认；没成的原因留在确认框里，成了就关上", async () => {
    const { view, list } = await predictions("betting");
    await userEvent.click(row(TITLE).getByRole("button", { name: "提前截止" }));
    const confirm = within(await screen.findByRole("dialog", { name: `现在就截止「${TITLE}」？` }));
    expect(send).not.toHaveBeenCalled();
    send.mockRejectedValueOnce(new Error("已经截止了"));
    await userEvent.click(confirm.getByRole("button", { name: "截止" }));
    expect(await confirm.findByText("已经截止了")).toBeInTheDocument();
    await userEvent.click(confirm.getByRole("button", { name: "截止" }));
    await closed();
    const payload = { tournamentId: view.id, predictionId: custom(list).id };
    expect(sent("cee.tournament.predictionClose")).toEqual([payload, payload]);
  });

  it("删除要先确认，说明押的会退回；取消就什么都不发", async () => {
    const { view, list } = await predictions("betting");
    const remove = async () => {
      await userEvent.click(row(TITLE).getByRole("button", { name: "删除" }));
      return within(await screen.findByRole("dialog", { name: `删除「${TITLE}」？` }));
    };
    const first = await remove();
    expect(first.getByText("押在上面的会全部退回。")).toBeInTheDocument();
    await userEvent.click(first.getByRole("button", { name: "取消" }));
    await closed();
    expect(send).not.toHaveBeenCalled();
    await userEvent.click((await remove()).getByRole("button", { name: "删除" }));
    expect(sent("cee.tournament.predictionRemove")).toEqual([
      { tournamentId: view.id, predictionId: custom(list).id },
    ]);
    await closed();
  });

  it("截止了的不能再截止；跟着对局走的也没有公布结果", async () => {
    await predictions("betting");
    const champion = row("谁会夺冠");
    expect(champion.getByRole("button", { name: "删除" })).toBeInTheDocument();
    expect(champion.queryByRole("button", { name: "提前截止" })).toBeNull();
    expect(champion.queryByRole("button", { name: "公布结果" })).toBeNull();
  });

  it("自己出的题：选出答案、写上说明，公布出去", async () => {
    const { view, list } = await predictions("betting", (all) =>
      all.map((entry) => (entry === custom(all) ? { ...entry, status: "closed" } : entry))
    );
    const showToast = vi.fn();
    useCEEStore.setState({ showToast });
    await userEvent.click(row(TITLE).getByRole("button", { name: "公布结果" }));
    const dialog = within(await screen.findByRole("dialog", { name: TITLE }));
    await userEvent.click(dialog.getByRole("button", { name: /^不会/ }));
    await userEvent.type(
      dialog.getByRole("textbox", { name: "说明（可以不写）" }),
      " 四局就结束了 "
    );
    await userEvent.click(dialog.getByRole("button", { name: "公布：不会" }));
    expect(sent("cee.tournament.predictionAnswer")).toEqual([
      {
        tournamentId: view.id,
        predictionId: custom(list).id,
        answer: { winners: ["1"], note: "四局就结束了" },
      },
    ]);
    await closed();
    expect(showToast).toHaveBeenCalledExactlyOnceWith("结果已公布", "success");
  });

  it("公布过的能改：打开停在原来的答案上，改成都不算就全部退回", async () => {
    await predictions("finished", (all) => [custom(all)]);
    const showToast = vi.fn();
    useCEEStore.setState({ showToast });
    // 只有出了结果的几项时直接摊开，不用再点一次。
    expect(row(TITLE).getByText("结果：不会")).toBeInTheDocument();
    expect(row(TITLE).queryByRole("button", { name: "删除" })).toBeNull();
    await userEvent.click(row(TITLE).getByRole("button", { name: "改结果" }));
    const dialog = within(await screen.findByRole("dialog", { name: TITLE }));
    expect(dialog.getByRole("button", { name: "不会" })).toHaveFocus();
    await userEvent.click(dialog.getByRole("button", { name: /^都不算/ }));
    await userEvent.click(dialog.getByRole("button", { name: "全部退回" }));
    expect(sent("cee.tournament.predictionAnswer")).toEqual([
      expect.objectContaining({ answer: { winners: [], note: null } }),
    ]);
    await closed();
    expect(showToast).toHaveBeenCalledExactlyOnceWith("已作废，押的都退回了", "success");
  });
});

describe("推荐开哪些", () => {
  it("已经开了的不再推荐；依据的对局没了的那一项不算开过", async () => {
    const { view } = await predictions("betting", () => []);
    const titles = () =>
      within(screen.getByRole("region", { name: "推荐" }))
        .getAllByRole("checkbox")
        .map((box) => box.closest("label")!.textContent);
    const before = titles();
    expect(before[0]).toMatch(/^谁会赢/);
    const { predictions: data } = panelScene("betting");
    const base = data.predictions.find(({ spec }) => spec.kind === "winner")!;
    const matchId = view.matches.find(({ begun, result }) => !begun && !result)!.id;
    const winner: Prediction = { ...base, spec: { kind: "winner", matchId } };
    const push = (entry: Prediction) =>
      act(() => useCEETournamentStore.setState({ predictions: { ...data, predictions: [entry] } }));
    push(winner);
    expect(titles()).toEqual(before.slice(1));
    push({ ...winner, cancelled: { place: "谢幕赛", names: [] } });
    expect(titles()).toEqual(before);
  });

  it("没有能推荐的，也没开过：说明先去排对局，点了就到对局页", async () => {
    await predictions(
      "betting",
      () => [],
      (view) => ({ ...view, matches: [], stages: [], players: [] })
    );
    expect(screen.getByText(/^还没有开过预测。/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "推荐" })).toBeNull();
    await userEvent.click(screen.getByRole("link", { name: "去排对局" }));
    expect(screen.getByRole("tab", { name: /对局/ })).toHaveAttribute("aria-selected", "true");
  });

  it("点「加一项预测」打开弹窗，关掉就回来", async () => {
    await predictions("betting");
    await userEvent.click(screen.getByRole("button", { name: "加一项预测" }));
    expect(await screen.findByRole("dialog", { name: "加一项预测" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await closed();
    expect(send).not.toHaveBeenCalled();
  });
});
