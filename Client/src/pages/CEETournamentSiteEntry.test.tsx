import { render, screen, within, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, it, expect, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/Tooltip";
import LandingPage from "./LandingPage";
import CEETournamentLobbyPage from "./CEETournamentLobbyPage";
import { CEETournamentEventCreate, CEETournamentEventPage } from "./CEETournamentEventPage";
import CEETournamentAccountLayout from "./CEETournamentAccountLayout";
import { useAccountStore } from "@/stores/UseAccountStore";
vi.mock("@/config/CEETournamentEntry", async (load) => ({
  ...(await load<typeof import("@/config/CEETournamentEntry")>()),
  ceeTournamentEnabled: true,
}));
const listPath = "/api/cee/tournament-events";
const summer = { eventId: "summer", title: "夏日杯", role: "player" };
function mount(path = "/") {
  useAccountStore.setState({ status: "unavailable", profile: null });
  return render(
    <MemoryRouter initialEntries={[path]}>
      <TooltipProvider>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/cee/tournament" element={<CEETournamentLobbyPage />} />
          <Route path="/cee/tournament/new" element={<CEETournamentEventCreate />} />
          <Route path="/cee/tournament/events/:eventId" element={<CEETournamentEventPage />} />
          <Route path="/private-tools/cee/matches/:matchId/player" element={<h1>选手房</h1>} />
        </Routes>
      </TooltipProvider>
    </MemoryRouter>
  );
}
afterEach(() => vi.unstubAllGlobals());
it("enters via the unchanged poster and lists this account’s events, then its assigned room", async () => {
  const user = userEvent.setup();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === listPath) return Response.json({ events: [summer], canCreate: false });
      if (url === listPath + "/summer")
        return Response.json({
          ...summer,
          teams: [{ id: "x", label: "星海队" }],
          rooms: [{ matchId: "final", title: "夏日决赛", mode: "duel" }],
          own: { applicationId: "p01", label: "橘子", teamId: "x", status: "approved" },
        });
      return new Response(null, { status: 404 });
    })
  );
  mount();
  const card = within(screen.getByTestId("game-entry-animecharguessr"));
  expect(card.getByRole("link", { name: /多人模式/ })).toHaveAttribute("href", "/cee");
  expect(card.getByRole("link", { name: /排位赛/ })).toHaveAttribute("href", "/cee/ranked");
  await user.click(card.getByRole("link", { name: /锦标赛/ }));
  expect(screen.queryByRole("link", { name: "创建赛事" })).toBeNull();
  await user.click(await screen.findByRole("link", { name: /夏日杯/ }));
  const room = await screen.findByRole("article", { name: "夏日决赛" });
  expect(screen.queryByText("报名与分队")).toBeNull();
  await user.click(within(room).getByRole("link", { name: "进入房间" }));
  expect(await screen.findByRole("heading", { name: "选手房" })).toBeInTheDocument();
});
it("accepts a code and public name without providing roster or rooms for a pending applicant", async () => {
  const applicant = {
    ...summer,
    role: "applicant",
    teams: [{ id: "hidden", label: "秘密队" }],
    rooms: [{ matchId: "secret", title: "私有房", mode: "duel" }],
    applications: [{ applicationId: "alice", label: "敏感名单" }],
    own: { applicationId: "me", label: "橘子", status: "pending" },
  };
  const calls = vi.fn(async (url: string) =>
    url === listPath ? Response.json({ events: [], canCreate: false }) : Response.json(applicant)
  );
  vi.stubGlobal("fetch", calls);
  mount("/cee/tournament");
  await screen.findByText(/暂无赛事/);
  fireEvent.change(screen.getByLabelText("赛事邀请码"), { target: { value: "summer" } });
  fireEvent.change(screen.getByLabelText("参赛显示名"), { target: { value: "橘子" } });
  fireEvent.click(screen.getByRole("button", { name: "提交赛事报名" }));
  expect(await screen.findByText("报名已提交，等待主办方审核。")).toBeInTheDocument();
  expect(screen.queryByText(/私有房|秘密队|敏感名单/)).toBeNull();
  expect(calls).toHaveBeenCalledWith(
    listPath + "/summer/applications",
    expect.objectContaining({ body: JSON.stringify({ label: "橘子" }) })
  );
  expect(screen.queryByRole("combobox", { name: "分配队伍" })).toBeNull();
});
it("owner can assign a member and schedule precisely the selected roster and named room", async () => {
  const owner = {
    ...summer,
    role: "owner",
    revision: 2,
    teams: [
      { id: "a", label: "红队" },
      { id: "b", label: "蓝队" },
    ],
    rooms: [] as unknown[],
    applications: [
      { applicationId: "r", label: "小红", teamId: "a", status: "approved" },
      { applicationId: "b", label: "小蓝", teamId: "b", status: "approved" },
      {
        applicationId: "g",
        label: "新选手",
        status: "pending",
        teamId: undefined as undefined | string,
      },
    ],
  };
  const posts: { url: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      if (init.method === "POST") {
        if (typeof init.body !== "string") throw new Error("Expected JSON request body");
        const body = JSON.parse(init.body);
        posts.push({ url, body });
        owner.revision++;
        if (url.endsWith("/review")) {
          owner.applications[2].teamId = body.teamId;
          owner.applications[2].status = "approved";
        } else owner.rooms.push({ matchId: "room-q", title: "半决赛", mode: "duel" });
      }
      return Response.json(owner);
    })
  );
  mount("/cee/tournament/events/summer");
  const app = await screen.findByRole("listitem", { name: "新选手" });
  fireEvent.change(within(app).getByLabelText("分配队伍"), { target: { value: "b" } });
  fireEvent.click(within(app).getByRole("button", { name: "保存分队" }));
  await waitFor(() =>
    expect(posts[0]).toEqual({
      url: listPath + "/summer/review",
      body: { applicationId: "g", teamId: "b", expectedRevision: 2 },
    })
  );
  await screen.findByRole("checkbox", { name: "红队" });
  fireEvent.click(screen.getByRole("checkbox", { name: "红队" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "蓝队" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "小红" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "新选手" }));
  fireEvent.change(screen.getByLabelText("房间名称"), { target: { value: "半决赛" } });
  fireEvent.click(screen.getByRole("button", { name: "创建比赛房间" }));
  expect(await screen.findByRole("article", { name: "半决赛" })).toBeInTheDocument();
  expect(posts[1]).toMatchObject({
    url: listPath + "/summer/rooms",
    body: {
      title: "半决赛",
      applicationIds: ["r", "g"],
      teamIds: ["a", "b"],
      mode: "duel",
      expectedRevision: 3,
    },
  });
  expect(screen.getByRole("link", { name: "管理房间" })).toHaveAttribute(
    "href",
    "/private-tools/cee/matches/room-q/organizer?event=summer"
  );
});

it("configures seeded double elimination, shows the live bracket and binds a scheduled match", async () => {
  const owner = {
    ...summer,
    role: "owner",
    revision: 1,
    teams: [
      { id: "a", label: "红队" },
      { id: "b", label: "蓝队" },
      { id: "c", label: "绿队" },
    ],
    applications: [
      { applicationId: "r", label: "小红", teamId: "a", status: "approved" },
      { applicationId: "b", label: "小蓝", teamId: "b", status: "approved" },
      { applicationId: "g", label: "小绿", teamId: "c", status: "approved" },
    ],
    rooms: [] as unknown[],
    stage: undefined as unknown,
  };
  const first = {
    id: "U1-0",
    group: "upper",
    round: 1,
    index: 0,
    bestOf: 1,
    status: "ready",
    teams: ["b", "a"],
    sources: [{ seed: 0 }, { seed: 1 }],
  };
  const stage = {
    kind: "elimination",
    template: "doubleElimination",
    seeds: ["b", "a", "c"],
    bestOf: 1,
    finalBestOf: 3,
    resetFinal: false,
    matches: [
      first,
      {
        id: "U1-1",
        group: "upper",
        round: 1,
        index: 1,
        bestOf: 1,
        status: "bye",
        teams: ["c", null],
        sources: [{ seed: 2 }, { seed: 3 }],
        winner: "c",
      },
      {
        id: "U2-0",
        group: "upper",
        round: 2,
        index: 0,
        bestOf: 1,
        status: "pending",
        teams: [null, "c"],
        sources: [
          { match: "U1-0", outcome: "winner" },
          { match: "U1-1", outcome: "winner" },
        ],
      },
      {
        id: "L1-0",
        group: "lower",
        round: 1,
        index: 0,
        bestOf: 1,
        status: "pending",
        teams: [null, null],
        sources: [
          { match: "U1-0", outcome: "loser" },
          { match: "U1-1", outcome: "loser" },
        ],
      },
      {
        id: "F1",
        group: "final",
        round: 1,
        index: 0,
        bestOf: 3,
        status: "pending",
        teams: [null, null],
        sources: [
          { match: "U2-0", outcome: "winner" },
          { match: "L1-0", outcome: "winner" },
        ],
      },
    ],
  };
  const posts: { url: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      if (init.method === "POST") {
        if (typeof init.body !== "string") throw new Error("Expected JSON request body");
        const body = JSON.parse(init.body) as Record<string, unknown>;
        posts.push({ url, body });
        owner.revision++;
        if (url.endsWith("/stage/elimination")) owner.stage = stage;
        else if (url.endsWith("/rooms")) {
          owner.rooms.push({
            matchId: "round-one",
            title: "对阵 U1-0",
            mode: "duel",
            startAt: 1,
            endAt: 3600000,
            timeZone: "UTC",
          });
          owner.stage = {
            ...stage,
            matches: stage.matches.map((m) =>
              m.id === "U1-0" ? { ...m, status: "scheduled", matchId: "round-one" } : m
            ),
          };
        }
      }
      return Response.json(owner);
    })
  );
  mount("/cee/tournament/events/summer");
  const setup = await screen.findByRole("region", { name: "赛事阶段设置" });
  fireEvent.click(within(setup).getByRole("button", { name: "下移种子 1" }));
  fireEvent.click(within(setup).getByRole("button", { name: "上移种子 3" }));
  fireEvent.click(within(setup).getByRole("button", { name: "下移种子 2" }));
  fireEvent.click(within(setup).getAllByRole("button", { name: "移除" })[2]!);
  fireEvent.click(within(setup).getByRole("button", { name: "添加 绿队" }));
  fireEvent.change(within(setup).getByLabelText("普通对局 BO"), { target: { value: "1" } });
  fireEvent.change(within(setup).getByLabelText("总决赛 BO"), { target: { value: "3" } });
  fireEvent.click(within(setup).getByRole("checkbox", { name: /败者组冠军/ }));
  fireEvent.click(within(setup).getByRole("button", { name: "生成双败对阵表" }));
  expect(posts[0]).toMatchObject({
    url: listPath + "/summer/stage/elimination",
    body: {
      seeds: ["b", "a", "c"],
      bestOf: 1,
      finalBestOf: 3,
      resetFinal: false,
      expectedRevision: 1,
    },
  });
  const upper = await screen.findByRole("region", { name: "胜者组" });
  expect(within(upper).getAllByRole("article")).toHaveLength(3);
  expect(await screen.findByRole("region", { name: "败者组" })).toBeVisible();
  expect(await screen.findByText("轮空晋级")).toBeVisible();
  await waitFor(() => expect(upper.querySelectorAll("svg path")).toHaveLength(2));
  const ready = within(upper).getByRole("article", { name: /胜者组第 1 轮 · 1 场/ });
  fireEvent.click(within(ready).getByRole("button", { name: "安排对局" }));
  expect(await screen.findByText("安排对阵 U1-0")).toBeVisible();
  const submit = screen.getByRole("button", { name: "创建正式对局" });
  const form = submit.closest("form")!;
  expect(within(form).getByRole("combobox", { name: "房间玩法" })).toBeDisabled();
  expect(within(form).getByRole("checkbox", { name: "红队" })).toBeDisabled();
  fireEvent.click(within(form).getByRole("checkbox", { name: "小红" }));
  expect(submit).toBeDisabled();
  fireEvent.click(within(form).getByRole("checkbox", { name: "小红" }));
  fireEvent.click(submit);
  expect(posts[1]).toMatchObject({
    url: listPath + "/summer/rooms",
    body: {
      bracketNodeId: "U1-0",
      teamIds: ["b", "a"],
      applicationIds: ["b", "r"],
      mode: "duel",
      title: "对阵 U1-0",
      expectedRevision: 2,
    },
  });
  expect(await screen.findByRole("link", { name: "管理对局" })).toHaveAttribute(
    "href",
    "/private-tools/cee/matches/round-one/organizer?event=summer"
  );
  expect(screen.queryByRole("region", { name: "赛事阶段设置" })).toBeNull();
});

it("shows a player's final bracket result without exposing other rooms or owner controls", async () => {
  const event = {
    ...summer,
    teams: [
      { id: "a", label: "红队" },
      { id: "b", label: "蓝队" },
    ],
    rooms: [],
    own: { applicationId: "r", label: "小红", status: "approved", teamId: "a" },
    stage: {
      kind: "elimination",
      template: "doubleElimination",
      seeds: ["a", "b"],
      bestOf: 1,
      finalBestOf: 3,
      resetFinal: true,
      champion: "a",
      matches: [
        {
          id: "U1-0",
          group: "upper",
          round: 1,
          index: 0,
          bestOf: 1,
          status: "complete",
          teams: ["a", "b"],
          winner: "a",
          wins: [1, 0],
          sources: [{ seed: 0 }, { seed: 1 }],
        },
        {
          id: "F1",
          group: "final",
          round: 1,
          index: 0,
          bestOf: 3,
          status: "complete",
          teams: ["a", "b"],
          winner: "a",
          wins: [2, 0],
          sources: [
            { match: "U1-0", outcome: "winner" },
            { match: "U1-0", outcome: "loser" },
          ],
        },
        {
          id: "F2",
          group: "final",
          round: 2,
          index: 0,
          bestOf: 3,
          status: "skipped",
          teams: ["b", "a"],
          sources: [
            { match: "F1", outcome: "loser" },
            { match: "F1", outcome: "winner" },
          ],
        },
      ],
    },
  };
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(event))
  );
  mount("/cee/tournament/events/summer");
  expect(await screen.findByText("冠军：红队")).toBeVisible();
  expect(screen.getByText("无需加赛")).toBeVisible();
  expect(screen.getByRole("article", { name: "重置总决赛" })).toBeVisible();
  expect(screen.queryByRole("link", { name: "进入对局" })).toBeNull();
  expect(screen.queryByRole("button", { name: "安排对局" })).toBeNull();
  expect(screen.queryByRole("region", { name: "赛事阶段设置" })).toBeNull();
});

it("checks organizer permission, validates duplicate teams and only navigates after a confirmed create", async () => {
  let canCreate = false,
    attempts = 0;
  const owner = {
    eventId: "new-cup",
    title: "冬季杯",
    role: "owner",
    revision: 0,
    teams: [
      { id: "a", label: "红队" },
      { id: "b", label: "蓝队" },
    ],
    rooms: [],
    applications: [],
  };
  const calls = vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "POST") {
      attempts++;
      return attempts === 1 ? new Response(null, { status: 503 }) : Response.json(owner);
    }
    if (url === listPath) return Response.json({ events: [], canCreate });
    return Response.json(owner);
  });
  vi.stubGlobal("fetch", calls);
  mount("/cee/tournament/new");
  expect(await screen.findByText("当前账号没有创建赛事的权限。")).toBeVisible();
  canCreate = true;
  fireEvent.click(screen.getByRole("button", { name: "重新检查" }));
  const title = await screen.findByLabelText("赛事名称");
  fireEvent.change(title, { target: { value: "冬季杯" } });
  fireEvent.click(screen.getByRole("button", { name: "添加队伍" }));
  expect(screen.getByLabelText("第 3 队名称")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "移除末队" }));
  fireEvent.change(screen.getByLabelText("第 1 队名称"), { target: { value: "红队" } });
  fireEvent.change(screen.getByLabelText("第 2 队名称"), { target: { value: "红队" } });
  fireEvent.click(screen.getByRole("button", { name: "创建赛事" }));
  expect(await screen.findByText(/队名不能重复或留空/)).toBeVisible();
  expect(attempts).toBe(0);
  fireEvent.change(screen.getByLabelText("第 2 队名称"), { target: { value: "蓝队" } });
  fireEvent.click(screen.getByRole("button", { name: "创建赛事" }));
  expect(await screen.findByText(/未能确认创建/)).toBeVisible();
  expect(attempts).toBe(1);
  fireEvent.click(screen.getByRole("button", { name: "创建赛事" }));
  expect(await screen.findByRole("heading", { name: "冬季杯" })).toBeVisible();
  expect(calls).toHaveBeenCalledWith(
    listPath,
    expect.objectContaining({
      body: JSON.stringify({ title: "冬季杯", teamNames: ["红队", "蓝队"] }),
    })
  );
  expect(screen.getByRole("button", { name: "生成双败对阵表" })).toBeDisabled();
});

it("puts a deep-linked organizer in a scrollable account shell and returns to the lobby", async () => {
  useAccountStore.setState({ status: "unavailable", profile: null });
  render(
    <MemoryRouter initialEntries={["/cee/tournament/events/summer"]}>
      <TooltipProvider>
        <Routes>
          <Route element={<CEETournamentAccountLayout />}>
            <Route path="/cee/tournament/events/:eventId" element={<h1>赛事内容</h1>} />
            <Route path="/cee/tournament" element={<h1>大厅</h1>} />
          </Route>
        </Routes>
      </TooltipProvider>
    </MemoryRouter>
  );
  expect(
    within(screen.getByRole("region", { name: "赛事管理内容" })).getByRole("heading", {
      name: "赛事内容",
    })
  ).toBeVisible();
  await userEvent.setup().click(screen.getByRole("link", { name: "锦标赛大厅" }));
  expect(await screen.findByRole("heading", { name: "大厅" })).toBeVisible();
  expect(screen.queryByRole("region", { name: "赛事管理内容" })).toBeNull();
});
