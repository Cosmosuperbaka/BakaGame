import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CEETournamentListEntry, CEETournamentLobbyView } from "@bakagame/shared";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { QQ_GROUP_URL } from "@/data/PageMeta";
import { CONNECTION_LOST_TEXT } from "@/lib/ConnectionCopy";
import { rejectedProtocol } from "@/lib/ProtocolFailure";
import type { StateWatchView } from "@/lib/StateWatch";
import { TOURNAMENT_LOBBY_PATH, tournamentManagePath } from "@/lib/tournament/Labels";
import { lobbyScene } from "@/stories/fixtures/CEETournament";
import { chronicleEntries } from "@/stories/fixtures/CEETournamentChronicles";
import { dropped, presetCEE, presetCEETournament, watched } from "@/stories/StorePresets";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentStore } from "@/stores/UseCEETournamentStore";
import { AddressBar } from "@/test/AddressBar";
import CEETournamentLobbyPage from "./CEETournamentLobbyPage";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/CEEWs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/CEEWs")>()),
  send,
}));
beforeEach(() => {
  retryLobby.mockReset();
  send.mockReset();
  send.mockResolvedValue({ tournaments: [], next: null });
  presetCEE({ connected: true });
});

const retryLobby = vi.fn();
/** 打开大厅；`lobby` 改取到的内容，`state` 换掉整份状态。往届照真的去取，回应由 `send` 给。 */
function open({
  lobby = {},
  search = "",
  state = watched({ ...lobbyScene().lobby, ...lobby }),
}: {
  lobby?: Partial<CEETournamentLobbyView>;
  search?: string;
  state?: StateWatchView<CEETournamentLobbyView>;
} = {}) {
  const { loadArchive } = useCEETournamentStore.getInitialState();
  presetCEETournament({ lobby: state });
  useCEETournamentStore.setState({ loadArchive, retryLobby });
  render(
    <TooltipProvider>
      <MemoryRouter initialEntries={[`${TOURNAMENT_LOBBY_PATH}${search}`]}>
        <Routes>
          <Route path="/" element={<p>三款游戏</p>} />
          <Route path={TOURNAMENT_LOBBY_PATH} element={<CEETournamentLobbyPage />} />
          <Route
            path={tournamentManagePath(":tournamentId", "format")}
            element={<p>新赛事的赛制图</p>}
          />
        </Routes>
        <AddressBar />
      </MemoryRouter>
    </TooltipProvider>
  );
}
const address = () => screen.getByRole("status", { name: "地址" }).textContent;
const toTab = (name: RegExp) => userEvent.click(screen.getByRole("tab", { name }));
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));
/** 取往届的一页；`more` 时后面还有。 */
const page = (tournaments: CEETournamentListEntry[], more = false) => ({
  tournaments,
  next: more ? { endAt: tournaments.at(-1)!.endAt, id: tournaments.at(-1)!.id } : null,
});

it("入口在主页上，返回也直接回主页，不停在多人房大厅", async () => {
  open();
  await press("返回主页");
  expect(screen.getByText("三款游戏")).toBeInTheDocument();
});

describe("几个页签", () => {
  it("换页签写进地址，带着地址进来就停在那一页；回到第一页时地址是干净的", async () => {
    open({ search: "?tab=finished" });
    expect(screen.getByRole("tab", { name: /^已结束/ })).toHaveAttribute("aria-selected", "true");
    await toTab(/^官方赛事/);
    expect(address()).toBe("?tab=official");
    await toTab(/^进行中/);
    expect(address()).toBe("");
  });

  it("没有自己的赛事时没有「我的」；有就把没打完与打完的分开列", async () => {
    const { tournaments } = lobbyScene().lobby;
    const [first, second] = tournaments;
    const ended = { ...second!, id: "ENDED234", title: "去年的比赛", phase: "finished" as const };
    open({
      lobby: {
        tournaments: [
          { ...first!, title: "正在办的", duties: ["owner"] },
          { ...ended, duties: ["player"] },
        ],
      },
    });
    await toTab(/^我的/);
    expect(screen.getByText("正在办的")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /去年的比赛/ })).toBeInTheDocument();
  });

  it("「我的」在地址里、但已经没有自己的赛事了，回到进行中", () => {
    const { tournaments } = lobbyScene().lobby;
    open({
      search: "?tab=mine",
      lobby: { tournaments: tournaments.map((entry) => ({ ...entry, duties: [] })) },
    });
    expect(screen.queryByRole("tab", { name: /^我的/ })).toBeNull();
    expect(screen.getByRole("tab", { name: /^进行中/ })).toHaveAttribute("aria-selected", "true");
  });
});

describe("往届赛事", () => {
  it("打开页签才去取，翻到底为止；翻页失败时已经列出来的留着", async () => {
    const [first, second, third] = chronicleEntries();
    open();
    expect(send).not.toHaveBeenCalled();
    send.mockResolvedValueOnce(page([first!, second!], true));
    await toTab(/^已结束/);
    expect(await screen.findByRole("link", { name: new RegExp(second!.title) })).toBeVisible();
    expect(send).toHaveBeenLastCalledWith("cee.tournament.archive", {
      official: false,
      before: null,
    });
    send.mockImplementationOnce(() => rejectedProtocol({ code: "TIMEOUT", message: "超时" }));
    await press("更早的赛事");
    const retry = await screen.findByRole("button", { name: "没能取到，重试" });
    expect(screen.getByRole("link", { name: new RegExp(first!.title) })).toBeInTheDocument();
    send.mockResolvedValueOnce(page([third!]));
    await userEvent.click(retry);
    expect(await screen.findByRole("link", { name: new RegExp(third!.title) })).toBeVisible();
    expect(send).toHaveBeenLastCalledWith("cee.tournament.archive", {
      official: false,
      before: { endAt: second!.endAt, id: second!.id },
    });
    expect(screen.queryByRole("button", { name: "更早的赛事" })).toBeNull();
  });

  it("第一页就没取到，说清楚并能重试；一个都没有时照实说", async () => {
    send.mockImplementationOnce(() => rejectedProtocol({ code: "TIMEOUT", message: "超时" }));
    open({ search: "?tab=finished" });
    expect(await screen.findByText("往届赛事没能取到。")).toBeInTheDocument();
    await press("重试");
    expect(await screen.findByText("还没有打完的赛事。")).toBeInTheDocument();
  });

  it("官方页只取官方的；正有官方赛事在办时，往届另起一段", async () => {
    const { tournaments } = lobbyScene().lobby;
    const entries = chronicleEntries();
    send.mockResolvedValue(page(entries));
    open({
      search: "?tab=official",
      lobby: { tournaments: [{ ...tournaments[0]!, title: "正在办的官方赛", official: true }] },
    });
    expect(screen.getByText("正在办的官方赛")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "往届" })).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: entries[0]!.title })).toBeInTheDocument();
    expect(send).toHaveBeenLastCalledWith("cee.tournament.archive", {
      official: true,
      before: null,
    });
  });

  it("没有在办的官方赛事时直接列往届；一届都没有就说还没办过", async () => {
    open({ search: "?tab=official", lobby: { tournaments: [] } });
    expect(await screen.findByText("还没有办过官方赛事。")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "往届" })).toBeNull();
  });

  it("有在办的官方赛事、但往届一届都没有", async () => {
    const [entry] = lobbyScene().lobby.tournaments;
    open({ search: "?tab=official", lobby: { tournaments: [{ ...entry!, official: true }] } });
    expect(await screen.findByText("还没有办完的官方赛事。")).toBeInTheDocument();
  });
});

describe("新建赛事", () => {
  it("没有办赛权限的点开是去哪里申请；有徽章没登录的先登录", async () => {
    const promptLogin = vi.fn();
    useCEEStore.setState({ promptLogin });
    open({ lobby: { tournaments: [], canCreate: false } });
    expect(screen.getByText(/拥有「共建者」徽章的玩家可以办赛/)).toBeInTheDocument();
    await press("新建赛事");
    const dialog = within(await screen.findByRole("dialog", { name: "还没有办赛权限" }));
    expect(dialog.getByText(/进入官方 QQ 群申请权限/)).toBeInTheDocument();
    expect(dialog.getByRole("link", { name: "进入官方 QQ 群" })).toHaveAttribute(
      "href",
      QQ_GROUP_URL
    );
    await userEvent.click(dialog.getByRole("button", { name: "已有徽章，去登录" }));
    expect(promptLogin).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("填好标题建成，直接去排赛制", async () => {
    open({ lobby: { tournaments: [], canCreate: true } });
    expect(screen.getByText("现在没有赛事，新建一个吧。")).toBeInTheDocument();
    await press("新建赛事");
    const dialog = within(await screen.findByRole("dialog", { name: "新建赛事" }));
    const submit = dialog.getByRole("button", { name: "新建并去排赛制" });
    expect(submit).toBeDisabled();
    await userEvent.type(dialog.getByRole("textbox", { name: "标题" }), " 新春赛 ");
    await userEvent.click(dialog.getByRole("radio", { name: /^不收报名/ }));
    send.mockResolvedValueOnce({ tournamentId: "NEWCUP23" });
    await userEvent.click(submit);
    expect(send.mock.lastCall!.slice(0, 2)).toEqual([
      "cee.tournament.create",
      {
        info: expect.objectContaining({
          title: "新春赛",
          registration: expect.objectContaining({ mode: "closed", until: null }),
        }),
      },
    ]);
    expect(await screen.findByText("新赛事的赛制图")).toBeInTheDocument();
  });
});

describe("取不到与断开", () => {
  it("取不到时写原因，能重试", async () => {
    open({
      state: watched<CEETournamentLobbyView>(null, {
        error: { code: "INTERNAL_ERROR", message: "服务器开小差了" },
      }),
    });
    expect(screen.getByText("服务器开小差了")).toBeInTheDocument();
    await press("重试");
    expect(retryLobby).toHaveBeenCalledOnce();
  });

  it("入口关掉之后收起页签，只留回主页", async () => {
    open({ state: watched<CEETournamentLobbyView>(null, { gone: true }) });
    expect(screen.getByText("锦标赛暂时没有开放。")).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).toBeNull();
    await userEvent.click(screen.getAllByRole("button", { name: "返回主页" }).at(-1)!);
    expect(screen.getByText("三款游戏")).toBeInTheDocument();
  });

  it("断开时内容留着但点不动；连上却没能重新打开的，写原因并能重试", async () => {
    presetCEE({ connected: false });
    const error = { code: "INTERNAL_ERROR", message: "服务器开小差了" };
    open({ state: { ...dropped((at) => lobbyScene(at).lobby), error } });
    expect(screen.getAllByText(CONNECTION_LOST_TEXT)).not.toHaveLength(0);
    expect(screen.getByRole("main")).toHaveAttribute("inert");
    expect(screen.queryByRole("button", { name: "重试" })).toBeNull();
    act(() => useCEEStore.setState({ connected: true }));
    expect(screen.getAllByText("服务器开小差了")).not.toHaveLength(0);
    await press("重试");
    expect(retryLobby).toHaveBeenCalledOnce();
  });
});
