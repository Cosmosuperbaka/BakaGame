import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { StateWatchView } from "@/lib/StateWatch";
import { tournamentMatchPath } from "@/lib/tournament/Labels";
import { matchScene, type MatchMoment } from "@/stories/fixtures/CEETournament";
import { presetCEE, presetCEETournament, watched } from "@/stories/StorePresets";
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
