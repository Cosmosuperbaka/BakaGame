import { act, render, screen, within } from "@testing-library/react";
import type { CEETournamentMatchView } from "@bakagame/shared";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";
import type { StateWatchView } from "@/lib/StateWatch";
import { tournamentMatchPath, tournamentScreenPath } from "@/lib/tournament/Labels";
import {
  crowded,
  freshQuestion,
  matchScene,
  type MatchMoment,
} from "@/stories/fixtures/CEETournament";
import { dropped, presetCEE, presetCEETournament, watched } from "@/stories/StorePresets";
import { useCEETournamentStore } from "@/stores/UseCEETournamentStore";
import CEETournamentScreenPage from "./CEETournamentScreenPage";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/CEEWs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/CEEWs")>()),
  send,
}));

beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({});
});

function open(
  moment: MatchMoment,
  {
    state = (scene) => watched(scene(Date.now())),
    connected = true,
  }: {
    state?: (
      scene: (at: number) => CEETournamentMatchView
    ) => StateWatchView<CEETournamentMatchView>;
    connected?: boolean;
  } = {}
) {
  const match = matchScene(moment);
  presetCEE({ connected });
  presetCEETournament({ match: state((at) => matchScene(moment, at)) });
  render(
    <MemoryRouter initialEntries={[tournamentScreenPath(match.tournamentId, match.id)]}>
      <Routes>
        <Route
          path={tournamentMatchPath(":tournamentId", ":matchId")}
          element={<p>回到选手对局</p>}
        />
        <Route
          path={tournamentScreenPath(":tournamentId", ":matchId")}
          element={<CEETournamentScreenPage />}
        />
      </Routes>
    </MemoryRouter>
  );
  return match;
}
const xray = () => send.mock.calls.filter(([type]) => type === "cee.tournament.xray");

it("选手直达投屏地址时不渲染自己的反馈，直接回到对局", async () => {
  open("player");
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.queryByRole("region", { name: "比分" })).toBeNull();
  expect(await screen.findByText("回到选手对局")).toBeInTheDocument();
});

it("观众在后续推送中变成在场选手，立即撤掉投屏内容", async () => {
  const match = open("live");
  expect(screen.getByRole("region", { name: "比分" })).toBeInTheDocument();
  act(() =>
    useCEETournamentStore.setState({
      match: watched({ ...match, seatId: match.seats[0]!.id }),
    })
  );
  expect(screen.queryByRole("region", { name: "比分" })).toBeNull();
  expect(await screen.findByText("回到选手对局")).toBeInTheDocument();
});

it.each(["finished", "brawl"] as const)(
  "已有赛果或已按观众观看加赛的选手可以投屏，局面 %s",
  (moment) => {
    open(moment, {
      state: (scene) => {
        const match = scene(Date.now());
        const seat = match.seats[0]!;
        return watched({
          ...match,
          seatId: seat.id,
          board: {
            ...match.board,
            rows: match.board.rows.map((row) =>
              row.entrantId === seat.entrantId && !match.result ? { ...row, benched: true } : row
            ),
          },
        });
      },
    });
    expect(screen.getByRole("region", { name: "比分" })).toBeInTheDocument();
  }
);

it("导播按 X 键开 X 光，不用把鼠标移进画面", async () => {
  open("director");
  await userEvent.keyboard("x");
  expect(xray().map(([, payload]) => payload)).toEqual([{ on: true }]);
});

it("不是导播的人按 X 键没有反应，也看不到开关", async () => {
  open("live");
  await userEvent.keyboard("x");
  expect(xray()).toEqual([]);
  expect(screen.queryByRole("switch")).toBeNull();
});

it("谁都还没猜时放大题号与各方的时间、次数，有人猜了换成作答表", async () => {
  const match = open("director", {
    state: (scene) => watched(freshQuestion(scene(Date.now()))),
  });
  const standby = screen.getByRole("region", { name: "本题" });
  expect(standby).toHaveTextContent(`第 ${match.question!.number} 题`);
  for (const { name } of match.entrants) expect(standby).toHaveTextContent(name);
  expect(standby).toHaveTextContent(`第 1 / ${match.rules.settings.maxAttempts} 次`);
  expect(screen.queryByRole("table")).toBeNull();
  act(() => useCEETournamentStore.setState({ match: watched<CEETournamentMatchView>(match) }));
  expect((await screen.findAllByRole("table")).length).toBe(2);
  expect(screen.queryByRole("region", { name: "本题" })).toBeNull();
});

it("混战人多时一方一行：只写第几次、还剩几秒，谁不在场标在名字旁边", () => {
  open("clock", { state: (scene) => watched(crowded(scene(Date.now()), 12)) });
  const rows = within(screen.getByRole("region", { name: "比分" })).getAllByRole("listitem");
  const row = (name: string) => rows.find((item) => item.textContent.includes(name))!;
  expect(row("选手 6")).toHaveTextContent(/第 \d+ 次\s*\d+ 秒/);
  expect(row("选手 6")).toHaveTextContent("选手 6 不在场");
  expect(row("选手 7")).not.toHaveTextContent("不在场");
  expect(row("选手 7")).not.toHaveTextContent("猜中");
});

it("断线时说明画面停在什么时候，计时停住；连上后不留提示", () => {
  const match = open("director", { state: dropped, connected: false });
  const board = screen.getByRole("region", { name: "比分" });
  expect(board).toHaveAttribute("data-lost");
  expect(board).toHaveTextContent(/和服务器断开了，正在重连，画面停在 \d{2}:\d{2}:\d{2}/);
  expect(screen.queryByRole("timer")).toBeNull();
  act(() => useCEETournamentStore.setState({ match: watched<CEETournamentMatchView>(match) }));
  expect(board).not.toHaveAttribute("data-lost");
  expect(board).not.toHaveTextContent("断开");
  expect(screen.getAllByRole("timer").length).toBeGreaterThan(0);
});

it("连着却没能重新打开的，不说成断线", () => {
  const error = { code: "TIMEOUT", message: "请求超时" };
  open("director", { state: (scene) => ({ ...dropped(scene), error }) });
  expect(screen.getByRole("region", { name: "比分" })).toHaveTextContent("这一场没能重新打开");
});

it("打完的对局不会再变，断线了比分板也不说停住", () => {
  open("finished", { state: dropped, connected: false });
  expect(screen.getByRole("region", { name: "比分" })).not.toHaveAttribute("data-lost");
});
