import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ServerMessage } from "@bakagame/shared";
import { useCEETournamentPickSweep } from "@/hooks/UseCEETournamentPickDraft";
import {
  lobbyScene,
  matchScene,
  panelScene,
  TOURNAMENT_ID,
  tournamentScene,
} from "@/stories/fixtures/CEETournament";
import { STORY_PROFILE } from "@/stories/fixtures/Account";
import { rejectedProtocol } from "@/lib/ProtocolFailure";
import { deferred } from "@/test/Deferred";
import { useAccountStore } from "./UseAccountStore";
import {
  ceeTournamentOwnDraft,
  ceeTournamentPickKey,
  useCEETournamentDraftStore,
} from "./UseCEETournamentDraftStore";
import { useCEETournamentStore } from "./UseCEETournamentStore";

const socket = vi.hoisted(() => ({
  send: vi.fn(),
  messages: new Set<(message: ServerMessage) => void>(),
  statuses: new Set<(connected: boolean) => void>(),
}));

vi.mock("@/lib/CEEWs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/CEEWs")>()),
  send: socket.send,
  onMessage: (handler: (message: ServerMessage) => void) => {
    socket.messages.add(handler);
    return () => socket.messages.delete(handler);
  },
  onStatus: (handler: (connected: boolean) => void) => {
    socket.statuses.add(handler);
    handler(true);
    return () => socket.statuses.delete(handler);
  },
}));

const receive = (event: string, payload: unknown) =>
  socket.messages.forEach((handler) => handler({ type: "event", event, payload } as ServerMessage));
const push = (event: string, state: unknown, revision = 1) =>
  receive(event, { mode: "full", revision, state });
/** 接不上手里这一份的差量：中间少收了几次。 */
const pushOrphan = (event: string) =>
  receive(event, { mode: "patch", baseRevision: 98, revision: 99, operations: [] });
const reconnect = () => {
  socket.statuses.forEach((handler) => handler(false));
  socket.statuses.forEach((handler) => handler(true));
};
const settle = () => new Promise((resolve) => setTimeout(resolve));
const store = () => useCEETournamentStore.getState();
const sent = () => socket.send.mock.calls.map(([type]) => String(type).slice("cee.".length));

const { view, self } = tournamentScene("playoffs");
const match = matchScene("live");
const { stats, predictions, wallet } = panelScene("betting");
const { lobby, archive } = lobbyScene();
const openTournament = () => {
  const stop = store().watchTournament(TOURNAMENT_ID);
  push("cee.tournament.self", self);
  push("cee.tournament.state", view);
  return stop;
};

beforeEach(() => {
  socket.send.mockReset().mockResolvedValue({});
  socket.messages.clear();
  socket.statuses.clear();
  // 换一次账号，把上一条用例看过的赛事与对局忘掉。
  useAccountStore.setState({ status: "signedIn", profile: STORY_PROFILE });
  useAccountStore.setState({ status: "guest", profile: null });
  useCEETournamentStore.setState(useCEETournamentStore.getInitialState(), true);
  useCEETournamentDraftStore.setState({ drafts: {} });
  store().watchPanel("stats")();
});

describe("赛事与对局的订阅", () => {
  it("赛事与对局各走各的命令与事件，离开时关掉", () => {
    const stopTournament = openTournament();
    const target = { tournamentId: TOURNAMENT_ID, matchId: match.id };
    const stopMatch = store().watchMatch(target);
    push("cee.tournament.match", match);
    expect(store().tournament.view?.id).toBe(TOURNAMENT_ID);
    expect(store().self?.duties).toEqual(self.duties);
    expect(store().match.view?.id).toBe(target.matchId);

    stopMatch();
    stopTournament();
    expect(socket.send.mock.calls).toEqual([
      ["cee.tournament.open", { tournamentId: TOURNAMENT_ID }],
      ["cee.tournament.matchOpen", target],
      ["cee.tournament.matchClose", {}],
      ["cee.tournament.close", {}],
    ]);
  });

  it("推来别的赛事或别的对局不收", () => {
    store().watchTournament(TOURNAMENT_ID);
    store().watchMatch({ tournamentId: TOURNAMENT_ID, matchId: "另一场" });
    push("cee.tournament.state", { ...view, id: "另一个赛事" });
    push("cee.tournament.match", match);
    expect(store().tournament.view).toBeNull();
    expect(store().match.view).toBeNull();
    store().watchMatch({ tournamentId: "另一个赛事", matchId: match.id });
    push("cee.tournament.match", match);
    expect(store().match.view).toBeNull();
  });

  it("打开失败留下原因，重试再开一次", async () => {
    socket.send.mockReturnValueOnce(
      rejectedProtocol({ code: "TOURNAMENT_NOT_FOUND", message: "赛事不存在" })
    );
    store().watchTournament(TOURNAMENT_ID);
    await settle();
    expect(store().tournament).toMatchObject({
      gone: true,
      error: { code: "TOURNAMENT_NOT_FOUND" },
    });
    store().retryTournament();
    expect(socket.send).toHaveBeenCalledTimes(2);
    push("cee.tournament.state", view);
    expect(store().tournament.error).toBeNull();
  });

  it("身份的差量接不上时整个赛事重新打开", async () => {
    openTournament();
    await settle();
    pushOrphan("cee.tournament.self");
    expect(sent()).toEqual(["tournament.open", "tournament.open"]);
  });

  it("换看另一个赛事时，上一个的身份与钱包先撤下；回到同一个则留着", () => {
    openTournament()();
    push("cee.tournament.wallet", wallet);
    openTournament()();
    expect(store().self).not.toBeNull();
    store().watchTournament("另一个赛事");
    expect(store()).toMatchObject({ self: null, wallet: null });
  });
});

describe("数据与立刻捡钱", () => {
  it("切到新赛事时，迟到的旧身份和面板不会混进来或清掉新赛事的竞猜草稿", async () => {
    const next = "OTHERCUP";
    const key = ceeTournamentPickKey(next, "new");
    const draft = ceeTournamentOwnDraft({ advance: ["a"] }, true);
    useCEETournamentDraftStore.getState().put(key, draft);
    const stop = openTournament();
    await settle();
    const closePanel = store().watchPanel("predictions");
    closePanel();
    stop();
    store().watchTournament(next);
    store().watchPanel("predictions");
    push("cee.tournament.self", self);
    push("cee.tournament.stats", stats);
    push("cee.tournament.predictions", predictions);
    push("cee.tournament.wallet", wallet);
    const previousSelf = store().self;
    push("cee.tournament.predictions", null, 2);
    push("cee.tournament.wallet", null, 2);
    // 服务端先发本人的身份，再发赛事主状态。
    push("cee.tournament.self", { ...self, tournamentId: next });
    push("cee.tournament.state", { ...view, id: next });
    await settle();
    const sweep = () => {
      const data = store().predictions;
      if (data) renderHook(() => useCEETournamentPickSweep(next, data.predictions));
    };
    sweep();
    expect(useCEETournamentDraftStore.getState().drafts[key]).toBe(draft);
    expect(previousSelf).toBeNull();
    expect(store()).toMatchObject({
      self: { tournamentId: next },
      stats: null,
      predictions: null,
      wallet: null,
    });
    const current = {
      ...predictions,
      tournamentId: next,
      predictions: [{ id: "new", status: "open" }],
    };
    push("cee.tournament.predictions", current);
    push("cee.tournament.wallet", { ...wallet, tournamentId: next, balance: 7 });
    push("cee.tournament.wallet", wallet, 3);
    receive("cee.tournament.wallet", {
      mode: "patch",
      baseRevision: 1,
      revision: 2,
      operations: [{ op: "replace", path: "/balance", value: 8 }],
    });
    expect(store().wallet).toMatchObject({ tournamentId: next, balance: 8 });
    sweep();
    expect(useCEETournamentDraftStore.getState().drafts[key]).toBe(draft);
  });

  it.each(["成功", "超时"])(
    "旧赛事最后才%s，不耽误新赛事打开面板，也不会重复申请",
    async (result) => {
      const first = deferred<object>();
      socket.send.mockReturnValueOnce(first.promise);
      store().watchTournament("OTHERCUP")();
      openTournament();
      store().watchPanel("predictions");
      await settle();
      const expected = [
        "tournament.open",
        "tournament.close",
        "tournament.open",
        "tournament.panel",
      ];
      const beforeOldReply = sent();
      if (result === "成功") first.resolve({});
      else first.reject(new Error("timeout"));
      await settle();
      expect(beforeOldReply).toEqual(expected);
      expect(sent()).toEqual(expected);
      expect(store().tournament.live).toBe(true);
      expect(store().panelError).toBeNull();
    }
  );

  it("换到另一届的同名面板，旧面板回包和清理都不能影响它", async () => {
    const stop = openTournament();
    await settle();
    const first = deferred<object>();
    socket.send.mockReturnValueOnce(first.promise);
    const oldPanel = store().watchPanel("stats");
    stop();
    store().watchTournament("OTHERCUP");
    store().watchPanel("stats");
    push("cee.tournament.state", { ...view, id: "OTHERCUP" });
    await settle();
    first.reject(new Error("timeout"));
    await settle();
    expect(store().panelError).toBeNull();
    oldPanel();
    expect(socket.send).toHaveBeenLastCalledWith("cee.tournament.panel", { panel: "stats" });
  });

  it("断线后丢弃旧帧，重开没有全量时不申请面板，重试恢复后再申请", async () => {
    openTournament();
    await settle();
    store().watchPanel("stats");
    push("cee.tournament.stats", stats);
    socket.send.mockClear();
    socket.statuses.forEach((handler) => handler(false));
    push("cee.tournament.stats", { ...stats, matches: [] }, 2);
    expect(store().stats).toEqual(stats);
    socket.statuses.forEach((handler) => handler(true));
    await settle();
    expect(store().tournament.error?.code).toBe("STATE_MISSING");
    expect(sent()).toEqual(["tournament.open"]);
    store().retryTournament();
    push("cee.tournament.state", view);
    await settle();
    expect(sent()).toEqual(["tournament.open", "tournament.open", "tournament.panel"]);
  });

  it("点开才要，离开就不要了", async () => {
    openTournament();
    await settle();
    const stop = store().watchPanel("predictions");
    push("cee.tournament.predictions", predictions);
    push("cee.tournament.wallet", wallet);
    expect(store().predictions?.predictions).toHaveLength(predictions.predictions.length);
    expect(store().wallet?.balance).toBe(wallet?.balance);
    stop();
    expect(socket.send.mock.calls.slice(1)).toEqual([
      ["cee.tournament.panel", { panel: "predictions" }],
      ["cee.tournament.panel", { panel: null }],
    ]);
  });

  it("赛事还没打开时先记着，打开后再要；断线重连后自动再要一次", async () => {
    store().watchPanel("stats");
    openTournament();
    await settle();
    expect(sent()).toEqual(["tournament.open", "tournament.panel"]);
    reconnect();
    push("cee.tournament.state", view);
    await settle();
    expect(sent().slice(2)).toEqual(["tournament.open", "tournament.panel"]);
    push("cee.tournament.stats", stats);
    expect(store().stats?.matches).toHaveLength(stats.matches.length);
  });

  it("差量接不上时只重新要这一页", async () => {
    openTournament();
    await settle();
    store().watchPanel("stats");
    pushOrphan("cee.tournament.stats");
    expect(sent().slice(1)).toEqual(["tournament.panel", "tournament.panel"]);
  });

  it("收起这一页时服务端推来空的：手上的留着，回来不从骨架开始", async () => {
    openTournament();
    await settle();
    const stop = store().watchPanel("predictions");
    push("cee.tournament.predictions", predictions);
    push("cee.tournament.wallet", wallet);
    stop();
    push("cee.tournament.predictions", null, 2);
    push("cee.tournament.wallet", null, 2);
    expect(store().predictions?.predictions).toHaveLength(predictions.predictions.length);
    expect(store().wallet?.balance).toBe(wallet?.balance);
    // 空的也作数在差量的起点上：再打开时从新的一份全量接着走。
    store().watchPanel("predictions");
    push("cee.tournament.wallet", { ...wallet!, balance: 7 }, 3);
    expect(store().wallet?.balance).toBe(7);
  });

  it("赛事正在重新打开时不抢着要：每次打开都会收回上一次要的那一页", async () => {
    openTournament();
    await settle();
    socket.send.mockClear();
    const opened = deferred<object>();
    socket.send.mockReturnValueOnce(opened.promise);
    pushOrphan("cee.tournament.self");
    store().watchPanel("stats");
    expect(sent()).toEqual(["tournament.open"]);
    push("cee.tournament.state", view);
    opened.resolve({});
    await settle();
    expect(sent()).toEqual(["tournament.open", "tournament.panel"]);
  });

  it("换页时前一页的失败不算在新的一页上", async () => {
    openTournament();
    await settle();
    socket.send.mockReturnValueOnce(rejectedProtocol({ code: "UNKNOWN", message: "暂时不可用" }));
    store().watchPanel("stats");
    store().watchPanel("predictions");
    await settle();
    expect(store().panelError).toBeNull();

    socket.send.mockReturnValueOnce(rejectedProtocol({ code: "UNKNOWN", message: "暂时不可用" }));
    store().retryPanel();
    await settle();
    expect(store().panelError).toMatchObject({ message: "暂时不可用" });
    store().retryPanel();
    await settle();
    expect(store().panelError).toBeNull();
  });
});

describe("赛事大厅", () => {
  it("打开后跟着推送更新，离开时关掉", () => {
    const stop = store().watchLobby();
    push("cee.tournament.lobby", lobby);
    expect(store().lobby.view?.tournaments).toHaveLength(lobby.tournaments.length);
    stop();
    expect(sent()).toEqual(["tournament.lobbyOpen", "tournament.lobbyClose"]);
  });

  it("已结束的赛事一页一页往前翻，在途时不重复取", async () => {
    const [latest, earlier] = archive.tournaments;
    const next = { endAt: latest!.endAt!, id: latest!.id };
    const first = deferred<unknown>();
    socket.send.mockReturnValueOnce(first.promise);
    void store().loadArchive("all");
    void store().loadArchive("all");
    expect(socket.send).toHaveBeenCalledExactlyOnceWith("cee.tournament.archive", {
      official: false,
      before: null,
    });
    first.resolve({ tournaments: [latest], next });
    await settle();
    socket.send.mockResolvedValueOnce({ tournaments: [earlier], next: null });
    await store().loadArchive("all", true);
    expect(socket.send).toHaveBeenLastCalledWith("cee.tournament.archive", {
      official: false,
      before: next,
    });
    expect(store().archive.all).toMatchObject({
      tournaments: [latest, earlier],
      next: null,
      status: "ready",
    });
    // 已经翻到头：不再发请求。
    await store().loadArchive("all", true);
    expect(socket.send).toHaveBeenCalledTimes(2);
  });

  it("又打完一届，第一页换新：已经往前翻出来的接着留着，中间断开的从头看起", async () => {
    const entry = (id: string) => ({ ...archive.tournaments[0]!, id });
    const page = (ids: string[], next: string | null) => ({
      tournaments: ids.map(entry),
      next: next === null ? null : { endAt: 1, id: next },
    });
    const listed = () => store().archive.all.tournaments.map(({ id }) => id);
    socket.send.mockResolvedValueOnce(page(["4", "3"], "3"));
    await store().loadArchive("all");
    socket.send.mockResolvedValueOnce(page(["2", "1"], "1"));
    await store().loadArchive("all", true);

    socket.send.mockResolvedValueOnce(page(["5", "4"], "4"));
    await store().loadArchive("all");
    expect(listed()).toEqual(["5", "4", "3", "2", "1"]);
    expect(store().archive.all.next).toMatchObject({ id: "1" });

    socket.send.mockResolvedValueOnce(page(["8", "7"], "7"));
    await store().loadArchive("all");
    expect(listed()).toEqual(["8", "7"]);
    expect(store().archive.all.next).toMatchObject({ id: "7" });
  });

  it("翻页失败时已经翻出来的留着", async () => {
    socket.send.mockResolvedValueOnce({
      tournaments: archive.tournaments,
      next: { endAt: 1, id: "x" },
    });
    await store().loadArchive("official");
    socket.send.mockReturnValueOnce(rejectedProtocol({ code: "UNKNOWN", message: "暂时不可用" }));
    await store().loadArchive("official", true);
    expect(store().archive.official).toMatchObject({
      tournaments: archive.tournaments,
      status: "failed",
    });
  });

  it("有赛事从大厅里消失时，翻开过的已结束列表跟着更新", async () => {
    socket.send.mockResolvedValue({ tournaments: [], next: null });
    store().watchLobby();
    push("cee.tournament.lobby", lobby);
    await store().loadArchive("all");
    socket.send.mockClear();
    push("cee.tournament.lobby", { ...lobby, tournaments: lobby.tournaments.slice(1) }, 2);
    expect(socket.send.mock.calls).toEqual([
      ["cee.tournament.archive", { official: false, before: null }],
    ]);
  });
});

describe("换账号", () => {
  it("上一个账号看到的都撤下，在途的翻页回包不再收", async () => {
    openTournament();
    push("cee.tournament.wallet", wallet);
    store().watchLobby();
    push("cee.tournament.lobby", lobby);
    const reply = deferred<unknown>();
    socket.send.mockReturnValue(reply.promise);
    void store().loadArchive("all");

    useAccountStore.setState({ status: "signedIn", profile: STORY_PROFILE });
    push("cee.tournament.wallet", wallet);
    push("cee.tournament.self", self);
    push("cee.tournament.state", view);
    push("cee.tournament.lobby", lobby);
    expect(store()).toMatchObject({ self: null, wallet: null });
    expect(store().tournament.view).toBeNull();
    expect(store().lobby.view).toBeNull();
    reply.resolve(archive);
    await settle();
    expect(store().archive.all).toMatchObject({ tournaments: [], status: "idle" });
  });

  it("首屏才读出是谁、或只是资料更新，不算换账号", () => {
    useAccountStore.setState({ status: "loading", profile: null });
    openTournament();
    useAccountStore.setState({ status: "signedIn", profile: STORY_PROFILE });
    useAccountStore.setState({ profile: { ...STORY_PROFILE, name: "改了名" } });
    expect(store().tournament.view?.id).toBe(TOURNAMENT_ID);
    expect(store().self).not.toBeNull();
  });
});
