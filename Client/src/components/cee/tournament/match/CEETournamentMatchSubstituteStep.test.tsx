import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { matchScene, tournamentScene } from "@/stories/fixtures/CEETournament";
import { watched } from "@/stories/StorePresets";
import { useCEETournamentStore as store } from "@/stores/UseCEETournamentStore";
import { useCEETournamentMatch } from "../UseCEETournamentSync";
import { CEETournamentMatchSubstituteStep } from "./CEETournamentRefereeSteps";

const base = matchScene("beforeReferee");
const match = { ...base, actions: { ...base.actions, substitute: true } };
const { view } = tournamentScene("playoffs", "manager");
const roster = {
  ...view,
  id: match.tournamentId,
  members: [
    {
      ...view.members[0]!,
      id: "reserve",
      label: "候补甲",
      awaiting: null,
      teamId: null,
      staff: [],
    },
  ],
};

afterEach(() => store.setState(store.getInitialState(), true));

function show() {
  const stop = vi.fn();
  const watchTournament = vi.fn(() => stop);
  const retryTournament = vi.fn();
  store.setState({
    tournament: watched(roster, { live: false }),
    watchTournament,
    retryTournament,
  });
  const mounted = render(
    <Dialog open>
      <DialogContent framed>
        <CEETournamentMatchSubstituteStep match={match} onDone={vi.fn()} />
      </DialogContent>
    </Dialog>
  );
  return { ...mounted, stop, watchTournament, retryTournament };
}

it("同赛事的旧名单不能跳过订阅，收到全量和后续更新后仍持有到关窗", async () => {
  const { unmount, watchTournament, stop } = show();
  expect(watchTournament).toHaveBeenCalledWith(match.tournamentId);
  await userEvent.click(screen.getAllByRole("button", { name: "指定替补" })[0]!);
  expect(await screen.findByText("正在读取赛事名单")).toBeInTheDocument();
  expect(screen.queryByText("候补甲")).toBeNull();
  act(() => store.setState({ tournament: watched(roster) }));
  await userEvent.click(await screen.findByRole("button", { name: "候补甲" }));
  const submit = screen.getByRole("button", { name: "确认指定" });
  expect(submit).toBeEnabled();
  act(() => store.setState({ tournament: watched({ ...roster, members: [] }) }));
  expect(submit).toBeDisabled();
  act(() => store.setState({ tournament: watched(roster) }));
  expect(submit).toBeDisabled();
  expect(watchTournament).toHaveBeenCalledTimes(1);
  expect(stop).not.toHaveBeenCalled();
  unmount();
  expect(stop).toHaveBeenCalledOnce();
});

it("名单失联后不再按旧人选提交，支持重试并丢弃其它赛事的状态", async () => {
  const { retryTournament } = show();
  act(() => store.setState({ tournament: watched(roster) }));
  await userEvent.click(screen.getAllByRole("button", { name: "指定替补" })[0]!);
  await userEvent.click(await screen.findByRole("button", { name: "候补甲" }));
  act(() =>
    store.setState({
      tournament: watched(roster, { live: false, error: { code: "ERROR", message: "加载失败" } }),
    })
  );
  expect(screen.getByRole("button", { name: "确认指定" })).toBeDisabled();
  await userEvent.click(await screen.findByRole("button", { name: "重试名单" }));
  expect(retryTournament).toHaveBeenCalledOnce();
  act(() => store.setState({ tournament: watched({ ...roster, id: "other" }) }));
  await waitFor(() => expect(screen.queryByText("候补甲")).toBeNull());
  expect(screen.getByRole("button", { name: "确认指定" })).toBeDisabled();
  act(() => store.setState({ tournament: watched(roster) }));
  expect(await screen.findByRole("button", { name: "候补甲" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "确认指定" })).toBeDisabled();
});

it("切换赛事时即使对局编号相同也不能呈现前一届的对局", () => {
  store.setState({ match: watched(match), watchMatch: () => () => {} });
  const { result } = renderHook(() => useCEETournamentMatch("other", match.id));
  expect(result.current.view).toBeNull();
});
