import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { StateWatchView } from "@/lib/StateWatch";
import { tournamentMatchPath } from "@/lib/tournament/Labels";
import { presetAccount, STORY_PROFILE } from "@/stories/fixtures/Account";
import {
  matchScene,
  practiceEntries,
  practiceMatchScene,
  type MatchMoment,
} from "@/stories/fixtures/CEETournament";
import { presetCEE, presetCEETournament, watched } from "@/stories/StorePresets";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentStore } from "@/stores/UseCEETournamentStore";
import CEETournamentMatchPage from "./CEETournamentMatchPage";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/CEEWs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/CEEWs")>()),
  send,
}));
const secure = vi.hoisted(() => vi.fn());
vi.mock("@/components/cee/UseCEESecureScreen", () => ({ useCEESecureScreen: secure }));
beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({});
  secure.mockReset();
  retryMatch.mockReset();
  presetCEE({ connected: true });
});

const retryMatch = vi.fn();
/** 打开对局页；`alter` 改这一场本身，`state` 换掉整份状态。 */
function open(
  moment: MatchMoment,
  alter: (match: CEETournamentMatchView) => CEETournamentMatchView = (match) => match,
  state?: StateWatchView<CEETournamentMatchView>
) {
  const match = alter(matchScene(moment));
  presetCEETournament({ match: state ?? watched(match) });
  useCEETournamentStore.setState({ retryMatch });
  render(
    <TooltipProvider>
      <MemoryRouter initialEntries={[tournamentMatchPath(match.tournamentId, match.id)]}>
        <Routes>
          <Route
            path={tournamentMatchPath(":tournamentId", ":matchId")}
            element={<CEETournamentMatchPage />}
          />
          <Route path="*" element={<p>赛事页</p>} />
        </Routes>
      </MemoryRouter>
    </TooltipProvider>
  );
  return match;
}

describe("按身份给不同的正文", () => {
  it("选手看到作答区，还在打时整个画面防截屏", () => {
    const match = open("player");
    expect(screen.getByRole("region", { name: "我方的猜测" })).toBeInTheDocument();
    expect(secure).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole("banner")).toHaveTextContent(match.tournamentTitle);
  });

  it("打完之后选手的画面不再防截屏", () => {
    open("player", (match) => ({ ...match, result: matchScene("finished").result }));
    expect(secure).toHaveBeenLastCalledWith(false);
  });

  it.each([
    ["before", false],
    ["paused", false],
    ["settled", false],
    ["betweenGames", false],
    ["overtime", true],
    ["finished", false],
  ] as const)("按正在作答的题保护选手窗口，当前局面 %s", (moment, enabled) => {
    open(moment, (match) => ({ ...match, seatId: match.seats[0]!.id }));
    expect(secure).toHaveBeenLastCalledWith(enabled);
  });

  it("已作废的题、恢复前的倒计时和没有当前题时不保护窗口", () => {
    const match = open("player");
    const push = (patch: Partial<CEETournamentMatchView>) =>
      act(() => useCEETournamentStore.setState({ match: watched({ ...match, ...patch }) }));
    push({ question: { ...match.question!, phase: "voided" } });
    expect(secure).toHaveBeenLastCalledWith(false);
    push({ pause: { resumeAt: Date.now() + 5_000 } });
    expect(secure).toHaveBeenLastCalledWith(false);
    push({ question: null });
    expect(secure).toHaveBeenLastCalledWith(false);
    push({ phase: "draining" });
    expect(secure).toHaveBeenLastCalledWith(true);
  });

  it("连接恢复期间的旧题和无法参赛的客户端不保护窗口", () => {
    const match = open("player");
    const publish = (state: StateWatchView<CEETournamentMatchView>) =>
      act(() => useCEETournamentStore.setState({ match: state }));
    publish(watched(match, { live: false, lostAt: Date.now() }));
    expect(secure).toHaveBeenLastCalledWith(false);
    publish(watched(match, { live: false }));
    expect(secure).toHaveBeenLastCalledWith(false);
    publish(watched(match));
    expect(secure).toHaveBeenLastCalledWith(true);
    publish(watched({ ...match, clientIssue: "outdated" }));
    expect(secure).toHaveBeenLastCalledWith(false);
    publish(watched({ ...match, clientIssue: "required" }));
    expect(secure).toHaveBeenLastCalledWith(false);
  });

  it("混战加赛里名次已经定了的选手，余下的题按观众看", () => {
    open("brawl", (match) => {
      const [seat] = match.seats;
      return {
        ...match,
        seatId: seat!.id,
        board: {
          ...match.board,
          rows: match.board.rows.map((row) =>
            row.entrantId === seat!.entrantId ? { ...row, benched: true } : row
          ),
        },
      };
    });
    expect(screen.getByText(/你的名次已定/)).toBeInTheDocument();
    expect(secure).toHaveBeenLastCalledWith(false);
    expect(screen.queryByRole("region", { name: "我方的猜测" })).toBeNull();
  });

  it("裁判的身份写在标题旁，比分下面多一块操作台；观众没有", () => {
    open("referee");
    expect(screen.getByRole("banner")).toHaveTextContent("裁判");
    expect(screen.getByRole("region", { name: "裁判操作" })).toBeInTheDocument();
    expect(secure).toHaveBeenLastCalledWith(false);
  });

  it("监看的管理员可选本页身份，不因兼有裁判资格直接进入操作台，重连时不能切换", () => {
    const match = open("referee", (view) => ({
      ...view,
      duties: ["referee", "director"],
      staffRole: "standby",
    }));
    expect(screen.getByRole("banner")).toHaveTextContent("监看中");
    expect(screen.queryByRole("region", { name: "裁判操作" })).toBeNull();
    expect(screen.getByRole("radio", { name: "裁判" })).toBeEnabled();
    act(() => useCEETournamentStore.setState({ match: watched(match, { live: false }) }));
    expect(screen.getByRole("radio", { name: "裁判" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: "导播" })).toBeDisabled();
  });

  it("观众只看，没有操作台与作答区", () => {
    open("live");
    expect(screen.queryByRole("region", { name: "裁判操作" })).toBeNull();
    expect(screen.queryByRole("region", { name: "我方的猜测" })).toBeNull();
  });

  it("表演赛在页首写明", () => {
    open("live", (match) => ({ ...match, title: "谢幕赛", exhibition: true }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("谢幕赛");
    expect(screen.getByRole("banner")).toHaveTextContent("表演赛");
  });
});

describe("进不去与被撤掉", () => {
  it("没能进入时写原因，能重试", async () => {
    const error = { code: "INTERNAL_ERROR", message: "服务器开小差了" };
    open("live", undefined, watched<CEETournamentMatchView>(null, { error }));
    expect(screen.getByText("服务器开小差了")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(retryMatch).toHaveBeenCalledOnce();
  });

  it("看着看着被撤掉，说清楚并能回赛事", async () => {
    open("live", undefined, watched<CEETournamentMatchView>(null, { gone: true }));
    expect(screen.getByText("这场对局已经被主办方撤掉。")).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: "返回赛事" }).at(-1)!);
    await waitFor(() => expect(screen.getByText("赛事页")).toBeInTheDocument());
  });
});

describe("训练房与正式对局隔离", () => {
  it("未排期的总决赛与赛程弹窗同名，阶段只在页首标签出现一次", () => {
    const { source } = practiceEntries()[0]!;
    expect(source.matchId).toBeNull();
    open("beforeReferee", () => practiceMatchScene("beforeReferee", { source }));
    const heading = screen.getByRole("heading", { level: 1, name: /总决赛/ });
    const banner = heading.closest("header")!;
    expect(heading).toHaveTextContent("总决赛");
    expect(heading).not.toHaveTextContent("淘汰赛");
    expect(within(banner).getByText("淘汰赛")).toBeInTheDocument();
    expect(banner.textContent?.match(/淘汰赛/g)).toHaveLength(1);
  });

  it("正式对局不出现任何训练房控件与标识", () => {
    open("referee");
    expect(screen.queryByRole("region", { name: "训练房" })).toBeNull();
    expect(screen.queryByText("训练房")).toBeNull();
    expect(screen.queryByText("不计入赛事")).toBeNull();
    expect(screen.queryByRole("button", { name: "从头再来" })).toBeNull();
    expect(screen.queryByRole("button", { name: "关闭训练房" })).toBeNull();
  });

  it("训练房在页首标明训练房与不计入赛事，坐下后不开启防截屏、不弹客户端拦截，并显示网页提示", () => {
    const match = practiceMatchScene("player", {
      manage: true,
      patch: { clientIssue: "required" },
    });
    presetAccount({ status: "signedIn", profile: STORY_PROFILE });
    presetCEETournament({ match: watched(match) });
    render(
      <TooltipProvider>
        <MemoryRouter initialEntries={[tournamentMatchPath(match.tournamentId, match.id)]}>
          <Routes>
            <Route
              path={tournamentMatchPath(":tournamentId", ":matchId")}
              element={<CEETournamentMatchPage />}
            />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    );
    expect(screen.getByRole("banner")).toHaveTextContent("训练房");
    expect(screen.getByRole("banner")).toHaveTextContent("不计入赛事");
    expect(screen.getByRole("region", { name: "训练房" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "我方的猜测" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "要用客户端作答" })).toBeNull();
    expect(screen.getByText(match.practice!.clientNotice)).toBeInTheDocument();
    expect(secure).toHaveBeenLastCalledWith(false);
  });

  it("训练房被关闭或过期时提示训练房已关闭，不写成被主办方撤掉", () => {
    const match = practiceMatchScene("referee", { manage: true });
    presetAccount({ status: "signedIn", profile: STORY_PROFILE });
    presetCEETournament({ match: watched(match) });
    const { rerender } = render(
      <TooltipProvider>
        <MemoryRouter initialEntries={[tournamentMatchPath(match.tournamentId, match.id)]}>
          <Routes>
            <Route
              path={tournamentMatchPath(":tournamentId", ":matchId")}
              element={<CEETournamentMatchPage />}
            />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    );
    presetCEETournament({ match: watched<CEETournamentMatchView>(null, { gone: true }) });
    rerender(
      <TooltipProvider>
        <MemoryRouter initialEntries={[tournamentMatchPath(match.tournamentId, match.id)]}>
          <Routes>
            <Route
              path={tournamentMatchPath(":tournamentId", ":matchId")}
              element={<CEETournamentMatchPage />}
            />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    );
    expect(screen.getByText("这间训练房已经关闭或过期。")).toBeInTheDocument();
    expect(screen.queryByText(/主办方撤掉/)).toBeNull();
    expect(screen.queryByRole("region", { name: "训练房" })).toBeNull();
    expect(screen.queryByRole("region", { name: "对局聊天" })).toBeNull();
  });

  it("没登录的人凭链接打开时提示先登录并可唤起登录弹窗", async () => {
    const promptLogin = vi.fn();
    useCEEStore.setState({ promptLogin });
    presetAccount({ status: "guest", profile: null });
    open(
      "live",
      undefined,
      watched<CEETournamentMatchView>(null, {
        gone: true,
        error: { code: "MATCH_NOT_FOUND", message: "对局不存在，或者你没有观看权限" },
      })
    );
    expect(screen.getByText(/请先登录/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "登录" }));
    expect(promptLogin).toHaveBeenCalledOnce();
  });

  it("训练房打完后可看本场数据与回放，并隐藏换裁判与导播", async () => {
    const match = practiceMatchScene("finished", {
      manage: true,
      patch: { duties: ["referee", "director"] },
    });
    presetAccount({ status: "signedIn", profile: STORY_PROFILE });
    presetCEETournament({ match: watched(match) });
    render(
      <TooltipProvider>
        <MemoryRouter initialEntries={[tournamentMatchPath(match.tournamentId, match.id)]}>
          <Routes>
            <Route
              path={tournamentMatchPath(":tournamentId", ":matchId")}
              element={<CEETournamentMatchPage />}
            />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    );
    expect(screen.getByRole("button", { name: "本场数据" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "看回放" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "换裁判与导播" })).toBeNull();
    send.mockResolvedValueOnce({ match, questions: [] });
    await userEvent.click(screen.getByRole("button", { name: "看回放" }));
    expect(send).toHaveBeenCalledWith("cee.tournament.matchLog", {
      tournamentId: match.tournamentId,
      matchId: match.id,
    });
  });

  it("准备阶段有 substitute 权限时管理员可打开安排替补，第一题锁定后自动消失", async () => {
    const match = open("before", (current) => ({
      ...current,
      duties: ["admin", "referee"],
      actions: { ...current.actions, substitute: true },
    }));
    const button = screen.getByRole("button", { name: "安排替补" });
    await userEvent.click(button);
    expect(await screen.findByRole("heading", { name: "单场替补" })).toBeInTheDocument();
    act(() =>
      useCEETournamentStore.setState({
        match: watched({
          ...match,
          actions: { ...match.actions, substitute: false },
        }),
      })
    );
    expect(await screen.findByText(/第一题已开出或本场已结束，替补已锁定/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "安排替补" })).toBeNull();
  });
});
