import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CEEPrivateMatchPlayer } from "./CEEPrivateMatchPlayer";

class Socket extends EventTarget {
  static OPEN = 1;
  static sockets: Socket[] = [];
  readyState = Socket.OPEN;
  send = vi.fn<(data: string) => void>();
  constructor() {
    super();
    Socket.sockets.push(this);
  }
  close() {
    this.dispatchEvent(new Event("close"));
  }
  receive(value: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(value) }));
  }
}
afterEach(() => {
  vi.unstubAllGlobals();
  Socket.sockets = [];
});

it("uses each signed-in socket's seat, submits a searched character, and reconnects without replay", () => {
  vi.stubGlobal("WebSocket", Socket);
  const { container: left } = render(<CEEPrivateMatchPlayer matchId="m" />);
  const { container: right } = render(<CEEPrivateMatchPlayer matchId="m" />);
  const leftView = within(left);
  const rightView = within(right);
  const entry = {
    matchId: "m",
    role: "player",
    phase: "guessing",
    matchPhase: "open",
    roundId: "q",
    roundNumber: 1,
    attempts: 0,
    canGuess: true,
  };
  act(() => {
    Socket.sockets[0].receive({
      operation: "entry",
      state: { ...entry, seatId: "A", teamId: "红队" },
    });
    Socket.sockets[1].receive({
      operation: "entry",
      state: { ...entry, seatId: "B", teamId: "蓝队" },
    });
  });
  expect(leftView.getByText("席位：A")).toBeInTheDocument();
  expect(rightView.getByText("席位：B")).toBeInTheDocument();
  fireEvent.change(leftView.getByLabelText("搜索角色"), { target: { value: "角色甲" } });
  fireEvent.click(leftView.getByRole("button", { name: "搜角色" }));
  expect(JSON.parse(Socket.sockets[0].send.mock.calls[0][0])).toEqual({
    operation: "search",
    keyword: "角色甲",
  });
  act(() =>
    Socket.sockets[0].receive({ operation: "search", results: [{ id: 3, label: "角色甲" }] })
  );
  fireEvent.click(leftView.getByRole("button", { name: "提交 角色甲" }));
  expect(JSON.parse(Socket.sockets[0].send.mock.calls[1][0])).toEqual({
    operation: "guess",
    roundId: "q",
    characterId: 3,
  });
  expect(Socket.sockets[1].send).not.toHaveBeenCalled();
  act(() => Socket.sockets[0].close());
  fireEvent.click(screen.getByRole("button", { name: "重新连接" }));
  act(() =>
    Socket.sockets[2].receive({
      operation: "entry",
      state: {
        ...entry,
        seatId: "A",
        teamId: "红队",
        attempts: 1,
        history: [{ label: "角色甲", correct: false, feedback: { year: "+" } }],
      },
    })
  );
  expect(leftView.getByText("席位：A")).toBeInTheDocument();
  expect(leftView.getByText("已猜 1 次")).toBeInTheDocument();
  expect(leftView.getByText("年份：+")).toBeInTheDocument();
  expect(rightView.queryByText("年份：+")).not.toBeInTheDocument();
  expect(Socket.sockets[2].send).not.toHaveBeenCalled();
});

it("keeps an eliminated entrant in the official finals standings view without input or old history", () => {
  vi.stubGlobal("WebSocket", Socket);
  render(<CEEPrivateMatchPlayer matchId="m" />);
  act(() =>
    Socket.sockets[0].receive({
      operation: "entry",
      state: {
        matchId: "m",
        role: "player",
        phase: "waiting",
        matchPhase: "open",
        roundId: "q3",
        roundNumber: 3,
        canGuess: true,
        qualifier: {
          phase: "finals",
          ownStatus: "eliminated",
          standings: [{ label: "参赛方 1", score: 3, eligible: true }],
        },
        history: [{ label: "old private guess", correct: true, feedback: {} }],
      },
    })
  );
  const panel = screen.getByRole("region", { name: "晋级赛积分榜" });
  expect(within(panel).getByText("决赛")).toBeInTheDocument();
  expect(within(panel).getByText("参赛方 1")).toBeInTheDocument();
  expect(screen.getByText("已淘汰，仅可查看赛事进度。")).toBeInTheDocument();
  expect(screen.queryByText("old private guess")).toBeNull();
  expect(screen.queryByLabelText("搜索角色")).toBeNull();
  expect(screen.queryByRole("button", { name: "下一题" })).toBeNull();
  expect(screen.queryByRole("region", { name: "比赛比分" })).toBeNull();
  expect(Socket.sockets[0].send).not.toHaveBeenCalled();
});

it("suppresses inputs even when a pause frame still carries canGuess, and waits for server resume", () => {
  vi.stubGlobal("WebSocket", Socket);
  render(<CEEPrivateMatchPlayer matchId="m" />);
  const state = {
    matchId: "m",
    role: "player",
    phase: "guessing",
    matchPhase: "open",
    roundId: "q",
    roundNumber: 1,
    canGuess: true,
  };
  const receive = (update: Record<string, unknown>) =>
    act(() => Socket.sockets[0].receive({ operation: "entry", state: { ...state, ...update } }));
  receive({ pause: { state: "paused", missingCount: 1, serverNow: 500, canResume: true } });
  expect(screen.getByText("比赛已暂停")).toBeInTheDocument();
  expect(screen.queryByLabelText("搜索角色")).toBeNull();
  expect(screen.queryByRole("button", { name: "继续比赛" })).toBeNull();

  receive({
    pause: { state: "resuming", missingCount: 0, serverNow: 800, resumeAt: 800, canResume: false },
  });
  expect(screen.getByText("等待服务器恢复比赛…")).toBeInTheDocument();
  expect(screen.queryByLabelText("搜索角色")).toBeNull();
  expect(Socket.sockets[0].send).not.toHaveBeenCalled();
  receive({});
  expect(screen.queryByText("比赛已暂停")).toBeNull();
  expect(screen.getByLabelText("搜索角色")).toBeInTheDocument();
});
