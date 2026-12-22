import { render, screen, within, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, it, expect, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/Tooltip";
import LandingPage from "./LandingPage";
import CEETournamentLobbyPage from "./CEETournamentLobbyPage";
import { CEETournamentEventPage } from "./CEETournamentEventPage";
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
