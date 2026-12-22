import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AccountProfile } from "@bakagame/shared";
import { tournamentSiteRoutes } from "@/config/CEETournamentSiteRoutes";
import { useAccountStore } from "@/stores/UseAccountStore";
import { CEEPrivateMatchApplicationPage } from "./CEEPrivateMatchApplicationPage";
import { CEEPrivateMatchCreatePage } from "./CEEPrivateMatchCreatePage";
import { CEEPrivateMatchEnrollmentPage } from "./CEEPrivateMatchEnrollmentPages";
import CEETournamentAccountLayout from "./CEETournamentAccountLayout";

vi.mock("@/components/account/AccountEntry", () => ({
  AccountButton: () => <button>本站账号</button>,
  AccountDialogs: () => null,
}));

const initialAccount = useAccountStore.getState();
const endpoint = "/api/cee/organizer-matches";
const matchId = "fixture-match";
const base = "/private-tools/cee/matches";
const owner = {
  matchId,
  title: "赛前测试",
  startAt: Date.UTC(2030, 3, 10, 2),
  endAt: Date.UTC(2030, 3, 10, 4),
  timeZone: "Asia/Shanghai",
  revision: 7,
  sealed: false,
  seatLimit: 2,
  teamIds: ["team-1", "team-2"],
  teams: [
    { id: "team-1", label: "左队" },
    { id: "team-2", label: "右队" },
  ],
  clueKeys: ["gender"],
  applications: [
    { applicationId: "a", label: "甲", status: "approved", teamId: "team-1" },
    { applicationId: "b", label: "乙", status: "approved", teamId: "team-2" },
    { applicationId: "r", label: "裁判丙", status: "pending", requestedRole: "referee" },
  ],
};

const setProfile = (id: string) => {
  useAccountStore.setState({
    status: "signedIn",
    profile: { ...initialAccount.profile, id, name: id } as AccountProfile,
  });
};

function mount(page: "new" | "enrollment" | "apply") {
  return render(
    <MemoryRouter initialEntries={[`${base}/${page === "new" ? page : matchId + "/" + page}`]}>
      <Routes>
        <Route element={<CEETournamentAccountLayout />}>
          <Route path={base + "/new"} element={<CEEPrivateMatchCreatePage />} />
          <Route path={base + "/:matchId/enrollment"} element={<CEEPrivateMatchEnrollmentPage />} />
          <Route path={base + "/:matchId/apply"} element={<CEEPrivateMatchApplicationPage />} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

const reply = (body: unknown) => Promise.resolve(Response.json(body));

afterEach(() => {
  vi.unstubAllGlobals();
  useAccountStore.setState(initialAccount, true);
});

describe("private pre-match registration", () => {
  it("mounts only gated pre-match routes and never a playable/broadcast route", () => {
    expect(tournamentSiteRoutes(false)).toEqual([]);
    expect(tournamentSiteRoutes(true)[0]?.children?.map((route) => route.path)).toEqual([
      base + "/new",
      base + "/:matchId/enrollment",
      base + "/:matchId/apply",
    ]);
  });

  it("uses existing site login; a guest cannot even request the private list", async () => {
    const fetcher = vi.fn(() => Promise.resolve(new Response(null, { status: 404 })));
    vi.stubGlobal("fetch", fetcher);
    useAccountStore.setState({ status: "guest", profile: null });
    mount("enrollment");
    expect(screen.getByRole("status")).toHaveTextContent("请先使用本站账号登录");
    expect(fetcher).not.toHaveBeenCalled();
    act(() => setProfile("outsider"));
    expect(await screen.findByText("当前账号无法查看该赛事的报名名单。")).toBeVisible();
    expect(screen.queryByRole("button", { name: "锁定名单" })).not.toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringContaining(endpoint + "/" + matchId + "/applications"),
      expect.objectContaining({ credentials: "include", cache: "no-store" })
    );
  });

  it("creates a scheduled match and only links to registration management", async () => {
    setProfile("owner");
    const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() =>
      reply({ matchId })
    );
    vi.stubGlobal("fetch", fetcher);
    mount("new");
    fireEvent.change(screen.getByLabelText("赛事名称"), { target: { value: "集训报名" } });
    fireEvent.change(screen.getByLabelText("开始时间"), { target: { value: "2030-04-10T10:00" } });
    fireEvent.change(screen.getByLabelText("结束时间"), { target: { value: "2030-04-10T12:00" } });
    await userEvent.click(screen.getByRole("button", { name: "创建比赛" }));
    expect(await screen.findByRole("link", { name: "管理报名" })).toHaveAttribute(
      "href",
      base + "/" + matchId + "/enrollment"
    );
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringContaining(endpoint),
      expect.objectContaining({ method: "POST", credentials: "include" })
    );
    // No organizer/account identity is supplied by the form; the server reads its authenticated session.
    const raw = fetcher.mock.calls[0]?.[1].body;
    if (typeof raw !== "string") throw new Error("Expected a JSON body");
    const body = JSON.parse(raw);
    expect(body).toMatchObject({
      title: "集训报名",
      mode: "duel",
      teamNames: ["第 1 队", "第 2 队"],
    });
    expect(body).not.toHaveProperty("ownerUserId");
  });

  it("waits for server confirmation, sends revision on owner actions, then displays the sealed roster", async () => {
    setProfile("owner");
    let record = owner;
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
      const url = String(_url);
      if (init.method === "POST" && url.endsWith("/applications/review")) {
        expect(JSON.parse(init.body as string)).toEqual({
          applicationId: "r",
          decision: "approve",
          expectedRevision: 7,
        });
        record = {
          ...record,
          revision: 8,
          applications: record.applications.map((row) =>
            row.applicationId === "r" ? { ...row, status: "approved" } : row
          ),
        };
      }
      if (init.method === "POST" && url.endsWith("/seal")) {
        expect(JSON.parse(init.body as string)).toEqual({ expectedRevision: 8 });
        record = { ...record, revision: 9, sealed: true };
      }
      return Response.json(record);
    });
    vi.stubGlobal("fetch", fetcher);
    mount("enrollment");
    const row = await screen.findByRole("listitem", { name: "裁判丙" });
    expect(screen.getByText(/赛程：.*Asia\/Shanghai/)).toBeVisible();
    await userEvent.click(within(row).getByRole("button", { name: "任命" }));
    expect(await screen.findByText("已任命")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "锁定名单" }));
    expect(await screen.findByText("名单已锁定")).toBeVisible();
    expect(screen.queryByRole("button", { name: "调整分队" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "撤销裁判职务" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "进入比赛控制台" })).not.toBeInTheDocument();
  });

  it("accepts a real application and never exposes a play link even after approval and seal", async () => {
    setProfile("applicant");
    let state = { sealed: false, accepting: true, application: null as object | null };
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method === "POST") {
        expect(JSON.parse(init.body as string)).toEqual({ label: "选手甲" });
        state = { ...state, application: { status: "pending" } };
      }
      return Response.json({ ...owner, ...state });
    });
    vi.stubGlobal("fetch", fetcher);
    mount("apply");
    await userEvent.type(await screen.findByLabelText("参赛显示名"), "选手甲");
    await userEvent.click(screen.getByRole("button", { name: "提交报名" }));
    expect(await screen.findByText("待审核")).toBeVisible();
    state = {
      sealed: true,
      accepting: false,
      application: { status: "approved", teamName: "左队" },
    };
    await userEvent.click(screen.getByRole("button", { name: "刷新状态" }));
    expect(await screen.findByText("已批准")).toBeVisible();
    expect(screen.getByText("左队")).toBeVisible();
    expect(screen.getByText(/尚不提供比赛或转播入口/)).toBeVisible();
    expect(screen.queryByRole("link", { name: "进入比赛" })).not.toBeInTheDocument();
    act(() => useAccountStore.setState({ status: "guest", profile: null }));
    expect(screen.queryByText("已批准")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("请先使用本站账号登录")
    );
  });
  it("sends the selected team and current revision for a reassignment, and requires refresh after a conflict", async () => {
    setProfile("owner");
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method === "POST") {
        expect(JSON.parse(init.body as string)).toEqual({
          applicationId: "a",
          decision: "assign",
          expectedRevision: 7,
          teamId: "team-2",
        });
        return new Response(null, { status: 404 });
      }
      return Response.json(owner);
    });
    vi.stubGlobal("fetch", fetcher);
    mount("enrollment");
    const row = await screen.findByRole("listitem", { name: "甲" });
    await userEvent.click(within(row).getByRole("combobox", { name: "分配队伍" }));
    await userEvent.click(await screen.findByRole("option", { name: "右队" }));
    await userEvent.click(within(row).getByRole("button", { name: "调整分队" }));
    expect(await screen.findByText("未能确认操作。请刷新名单后核对状态。")).toBeVisible();
    expect(screen.getByRole("button", { name: "锁定名单" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "调整分队" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "刷新名单" }));
    expect(await screen.findByRole("button", { name: "锁定名单" })).toBeEnabled();
  });
});
