import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeAll, beforeEach, vi } from "vitest";
import type { CEETournamentSelfView, CEETournamentView } from "@bakagame/shared";
import { TooltipProvider } from "@/components/ui/Tooltip";
import {
  TOURNAMENT_LOBBY_PATH,
  tournamentManagePath,
  type TournamentManagePart,
} from "@/lib/tournament/Labels";
import CEETournamentPage from "@/pages/CEETournamentPage";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentDraftStore } from "@/stores/UseCEETournamentDraftStore";
import { tournamentScene, type TournamentMoment } from "@/stories/fixtures/CEETournament";
import { presetCEE, presetCEETournament, watched } from "@/stories/StorePresets";
import { AddressVisits } from "@/test/AddressVisits";

/**
 * 赛事管理页各测试文件共用的支架：发送命令的桩，以及在整页上打开管理页的某一块。
 *
 * 用例文件要**最先**导入它：发送模块在这里被换成桩，先于它载入的组件拿到的还是真的。
 * 每个用例前都会清掉草稿与发送记录，命令一律当作成功；用例只覆盖自己关心的回应。
 */
const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/CEEWs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/CEEWs")>()),
  send,
}));

export { send };

// 每条都是在整页上一步步点，机器忙的时候要好几秒。
vi.setConfig({ testTimeout: 20_000 });
// 管理页按需加载，先装好，不算进第一条用例的时间。
beforeAll(() => import("@/components/cee/tournament/manage/CEETournamentManageTab"), 60_000);

/** 每改写一次地址都换一个 key，数得出写了几次。 */
export const visited = new Set<string>();
const visit = (key: string) => void visited.add(key);

const original = useCEEStore.getState().showToast;
beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({});
  visited.clear();
  useCEETournamentDraftStore.setState({ drafts: {} });
  useCEEStore.setState({ showToast: vi.fn() });
  return () => useCEEStore.setState({ showToast: original });
});

/** 以主办方的身份在整页上打开管理页的某一块；`alter` 改赛事，`selfOf` 改看的人。 */
export async function manage(
  moment: TournamentMoment,
  part: TournamentManagePart,
  alter: (view: CEETournamentView) => CEETournamentView = (view) => view,
  selfOf: (view: CEETournamentView, self: CEETournamentSelfView) => CEETournamentSelfView = (
    _view,
    self
  ) => self
) {
  const { view: base, self: manager } = tournamentScene(moment, "manager");
  const view = alter(base);
  const self = selfOf(view, manager);
  presetCEE({ connected: true });
  presetCEETournament({ tournament: watched(view), self });
  render(
    <TooltipProvider>
      <MemoryRouter initialEntries={[tournamentManagePath(view.id, part)]}>
        <AddressVisits onVisit={visit} />
        <Routes>
          <Route
            path={`${TOURNAMENT_LOBBY_PATH}/:tournamentId/:tab?/:part?`}
            element={<CEETournamentPage />}
          />
        </Routes>
      </MemoryRouter>
    </TooltipProvider>
  );
  // 每个文件头一次渲染整页最慢，机器忙时超过默认的一秒。
  await screen.findByRole("tablist", { name: "管理赛事" }, { timeout: 10_000 });
  return view;
}

/** 某一种命令发过的全部内容，按先后排。 */
export const sent = (type: string) =>
  send.mock.calls.flatMap(([sentType, payload]) => (sentType === type ? [payload] : []));
