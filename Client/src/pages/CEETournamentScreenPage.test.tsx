import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CEETournamentMatchView } from "@bakagame/shared";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import type { StateWatchView } from "@/lib/StateWatch";
import { tournamentMatchPath, tournamentPath, tournamentScreenPath } from "@/lib/tournament/Labels";
import { stubMatchMedia } from "@/test/MatchMedia";
import { presetAccount, STORY_PROFILE } from "@/stories/fixtures/Account";
import {
  crowded,
  freshQuestion,
  matchScene,
  practiceMatchScene,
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

it("单场转播页待命管理员须主动选择导播，单纯打开不申请执裁", async () => {
  const match = open("live", {
    state: (scene) =>
      watched<CEETournamentMatchView>({
        ...scene(Date.now()),
        staffRole: "standby",
      }),
  });
  const roles = () => send.mock.calls.filter(([type]) => type === "cee.tournament.matchRole");
  expect(roles()).toEqual([]);
  await userEvent.click(screen.getByRole("button", { name: "以导播身份转播" }));
  expect(roles()).toHaveLength(1);
  expect(roles()[0]![1]).toEqual({ matchId: match.id, role: "director" });
});

it("裁判兼任导播时，投屏不渲染操作台的私有答案", () => {
  const answer = { ...matchScene("xray").question!.answer!, nameCn: "裁判核题专用角色" };
  open("referee", {
    state: (scene) => {
      const match = scene(Date.now());
      return watched({
        ...match,
        duties: ["referee", "director"],
        staffRole: "referee",
        xray: false,
        question: { ...match.question!, phase: "guessing", answer: null, refereeAnswer: answer },
      });
    },
  });
  expect(screen.getByRole("region", { name: "比分" })).toBeInTheDocument();
  expect(document.body.innerHTML).not.toContain(answer.nameCn);
  expect(screen.queryByRole("radiogroup", { name: "本页身份" })).toBeNull();
  expect(screen.queryByRole("region", { name: "裁判核题" })).toBeNull();
  expect(screen.getByText("X 光关闭")).toBeInTheDocument();
});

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

it("直播操作隐藏时不能被点中，触屏按下即可唤醒，再点开关才切换 X 光", async () => {
  const style = document.createElement("style");
  style.textContent = readFileSync("src/components/cee/tournament/CEETournamentLive.css", "utf8");
  document.head.append(style);
  onTestFinished(() => style.remove());
  open("director");
  const toggle = screen.getByRole("switch");
  const exit = screen.getByRole("button", { name: "退出直播画面" });
  expect(getComputedStyle(toggle).pointerEvents).toBe("none");
  expect(getComputedStyle(exit).pointerEvents).toBe("none");
  act(() => toggle.focus());
  expect(getComputedStyle(toggle).pointerEvents).toBe("auto");
  act(() => toggle.blur());
  expect(getComputedStyle(toggle).pointerEvents).toBe("none");
  fireEvent.pointerDown(document.body, { pointerType: "touch", pointerId: 1 });
  expect(getComputedStyle(toggle).pointerEvents).toBe("auto");
  expect(xray()).toEqual([]);
  await userEvent.click(toggle);
  expect(xray()).toHaveLength(1);
});

it("断线、重开在途或失败时，导播的开关和快捷键都不能改 X 光，恢复全量后可以", async () => {
  const match = open("director");
  const received = watched(match);
  const stale = { ...received, live: false, lostAt: Date.now() };
  for (const state of [
    stale,
    { ...stale, lostAt: null },
    { ...stale, error: { code: "TIMEOUT", message: "请求超时" } },
  ]) {
    act(() => useCEETournamentStore.setState({ match: state }));
    const control = screen.getByRole("switch");
    await userEvent.click(control);
    await userEvent.keyboard("x");
    expect(xray()).toEqual([]);
    expect(control).toBeDisabled();
    expect(screen.getByRole("button", { name: "退出直播画面" })).toBeEnabled();
  }
  act(() => useCEETournamentStore.setState({ match: received }));
  await userEvent.click(screen.getByRole("switch"));
  expect(xray()).toHaveLength(1);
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

it("训练房的直播画面在标题旁标明训练房与不计入赛事", () => {
  const match = practiceMatchScene("director");
  presetCEE({ connected: true });
  presetCEETournament({ match: watched(match) });
  render(
    <MemoryRouter initialEntries={[tournamentScreenPath(match.tournamentId, match.id)]}>
      <Routes>
        <Route
          path={tournamentScreenPath(":tournamentId", ":matchId")}
          element={<CEETournamentScreenPage />}
        />
      </Routes>
    </MemoryRouter>
  );
  expect(screen.getByText("训练房 · 不计入赛事")).toBeInTheDocument();
});

it("训练房在直播画面打开期间被关闭时提示已关闭，并回到赛事页而不是死对局页", async () => {
  const match = practiceMatchScene("director");
  presetAccount({ status: "signedIn", profile: STORY_PROFILE });
  presetCEE({ connected: true });
  presetCEETournament({ match: watched(match) });
  const { rerender } = render(
    <MemoryRouter initialEntries={[tournamentScreenPath(match.tournamentId, match.id)]}>
      <Routes>
        <Route
          path={tournamentScreenPath(":tournamentId", ":matchId")}
          element={<CEETournamentScreenPage />}
        />
        <Route path={tournamentMatchPath(":tournamentId", ":matchId")} element={<p>死对局页</p>} />
        <Route path={tournamentPath(":tournamentId", "bracket")} element={<p>赛事对阵图</p>} />
      </Routes>
    </MemoryRouter>
  );
  presetCEETournament({ match: watched<CEETournamentMatchView>(null, { gone: true }) });
  rerender(
    <MemoryRouter initialEntries={[tournamentScreenPath(match.tournamentId, match.id)]}>
      <Routes>
        <Route
          path={tournamentScreenPath(":tournamentId", ":matchId")}
          element={<CEETournamentScreenPage />}
        />
        <Route path={tournamentMatchPath(":tournamentId", ":matchId")} element={<p>死对局页</p>} />
        <Route path={tournamentPath(":tournamentId", "bracket")} element={<p>赛事对阵图</p>} />
      </Routes>
    </MemoryRouter>
  );
  expect(screen.getByText("这间训练房已经关闭或过期。")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "返回赛事" }));
  expect(await screen.findByText("赛事对阵图")).toBeInTheDocument();
});

it("训练房直播画面按单/多阶段与表演赛口径显示副标题，不重复阶段名", () => {
  const match = practiceMatchScene("director", {
    source: {
      nodeId: null,
      matchId: "ex-1",
      title: "开幕赛",
      stageName: "淘汰赛",
      exhibition: true,
    },
    patch: { stages: 1, stageName: "淘汰赛", title: "开幕赛", exhibition: true },
  });
  presetCEE({ connected: true });
  presetCEETournament({ match: watched(match) });
  render(
    <MemoryRouter initialEntries={[tournamentScreenPath(match.tournamentId, match.id)]}>
      <Routes>
        <Route
          path={tournamentScreenPath(":tournamentId", ":matchId")}
          element={<CEETournamentScreenPage />}
        />
      </Routes>
    </MemoryRouter>
  );
  const header = screen.getByRole("banner");
  expect(header).toHaveTextContent("表演赛 · 开幕赛");
  expect(header).not.toHaveTextContent("淘汰赛");
});

it("导播可切换原视角、按队伍和按个人竖排精简视角，也支持按 V 键循环切换", async () => {
  open("xray");
  expect(screen.getAllByRole("table").length).toBe(2);
  const viewSwitch = within(screen.getByRole("radiogroup", { name: "猜测视角" }));
  await userEvent.click(viewSwitch.getByRole("radio", { name: "按队伍" }));
  await waitFor(() => expect(screen.queryByRole("table")).toBeNull());
  expect(document.querySelector("[data-compact-view='team']")).not.toBeNull();

  await userEvent.click(viewSwitch.getByRole("radio", { name: "按个人" }));
  await waitFor(() =>
    expect(document.querySelector("[data-compact-view='player']")).not.toBeNull()
  );

  await userEvent.keyboard("v");
  expect(await screen.findAllByRole("table")).toHaveLength(2);
});

it("按队伍看时，比分、次数与读秒只在比分板上写一次，列里留给猜测", async () => {
  const match = open("xray");
  await userEvent.click(screen.getByRole("radio", { name: "按队伍" }));
  for (const { id, name } of match.entrants) {
    const column = within(await screen.findByRole("region", { name: `${name}的猜测` }));
    expect(column.queryByText(/\d+\/\d+ 次/)).toBeNull();
    expect(column.queryAllByRole("listitem")).toHaveLength(
      match.question!.guesses.filter(({ entrantId }) => entrantId === id).length
    );
  }
});

it("导播大屏不展示任何对局聊天或私聊消息，防止泄密", () => {
  open("xray", {
    state: (scene) =>
      watched({
        ...scene(Date.now()),
        chat: {
          channel: "all",
          messages: [
            {
              id: "secret-1",
              createdAt: Date.now(),
              channel: "team",
              memberId: "p1",
              label: "选手甲",
              role: "player",
              entrantId: "t1",
              text: "这是绝密队内报点",
            },
            {
              id: "pub-1",
              createdAt: Date.now(),
              channel: "all",
              memberId: "r1",
              label: "小岚",
              role: "referee",
              entrantId: null,
              text: "准备开题",
            },
          ],
        },
      }),
  });
  expect(screen.queryByRole("region", { name: "对局聊天" })).toBeNull();
  expect(screen.queryByText("这是绝密队内报点")).toBeNull();
  expect(screen.queryByText("准备开题")).toBeNull();
});

it("训练房直播画面同样不展示任何对局聊天或私聊消息", () => {
  const match = practiceMatchScene("director", {
    patch: {
      chat: {
        channel: "all",
        messages: [
          {
            id: "prac-secret-1",
            createdAt: Date.now(),
            channel: "team",
            memberId: "p1",
            label: "选手甲",
            role: "player",
            entrantId: "t1",
            text: "练习房绝密队聊",
          },
          {
            id: "prac-pub-1",
            createdAt: Date.now(),
            channel: "all",
            memberId: "r1",
            label: "小岚",
            role: "referee",
            entrantId: null,
            text: "练习房公开公告",
          },
        ],
      },
    },
  });
  presetCEE({ connected: true });
  presetCEETournament({ match: watched(match) });
  render(
    <MemoryRouter initialEntries={[tournamentScreenPath(match.tournamentId, match.id)]}>
      <Routes>
        <Route
          path={tournamentScreenPath(":tournamentId", ":matchId")}
          element={<CEETournamentScreenPage />}
        />
      </Routes>
    </MemoryRouter>
  );
  expect(screen.queryByRole("region", { name: "对局聊天" })).toBeNull();
  expect(screen.queryByText("练习房绝密队聊")).toBeNull();
  expect(screen.queryByText("练习房公开公告")).toBeNull();
});

it("减弱动效下导播切换竖排精简视角仍立即生效且无残留表格", async () => {
  stubMatchMedia(true);
  try {
    open("xray");
    const viewSwitch = within(screen.getByRole("radiogroup", { name: "猜测视角" }));
    await userEvent.click(viewSwitch.getByRole("radio", { name: "按队伍" }));
    await waitFor(() => expect(screen.queryByRole("table")).toBeNull());
    expect(document.querySelector("[data-compact-view='team']")).not.toBeNull();

    await userEvent.click(viewSwitch.getByRole("radio", { name: "按个人" }));
    await waitFor(() =>
      expect(document.querySelector("[data-compact-view='player']")).not.toBeNull()
    );
  } finally {
    vi.unstubAllGlobals();
  }
});
