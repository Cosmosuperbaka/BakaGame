import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, matchRoutes, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";

import { createCEEPrivateMatchEnrollmentRoutes } from "./CEEPrivateMatchEnrollmentRoutes";

const paths = {
  apply: "/private-tools/cee/matches/test-match/apply",
  broadcast: "/private-tools/cee/matches/test-match/broadcast-view",
  create: "/private-tools/cee/matches/new",
  manage: "/private-tools/cee/matches/test-match/enrollment",
};

function mount(path: string) {
  const router = createMemoryRouter(createCEEPrivateMatchEnrollmentRoutes(true), {
    initialEntries: [path],
  });
  return render(<RouterProvider router={router} />);
}

afterEach(() => vi.unstubAllGlobals());

it("leaves the creation, management, and application pages unmounted by default", () => {
  for (const path of Object.values(paths)) {
    expect(matchRoutes(createCEEPrivateMatchEnrollmentRoutes(), path)).toBeNull();
  }
});

it("denied applicants see neither form, game links, nor organizer controls", async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
  vi.stubGlobal("fetch", fetch);
  const socket = vi.fn();
  vi.stubGlobal("WebSocket", socket);
  mount(paths.apply);
  expect(await screen.findByText(/暂时无法查看报名状态/u)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "提交报名" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
  expect(socket).not.toHaveBeenCalled();
});

it("shows only the established player's own approval and waits for a locked roster", async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(async () =>
      Response.json({
        sealed: false,
        accepting: true,
        application: { status: "approved", seatId: "private-seat" },
        ownerUserId: "do-not-render-owner",
      })
    )
    .mockImplementationOnce(async () =>
      Response.json({
        sealed: true,
        accepting: false,
        application: { status: "approved", seatId: "private-seat" },
      })
    );
  vi.stubGlobal("fetch", fetch);
  mount(paths.apply);
  expect(await screen.findByText("主办方锁定名单后可进场。")).toBeInTheDocument();
  expect(screen.queryByText("private-seat")).not.toBeInTheDocument();
  expect(screen.queryByText("do-not-render-owner")).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "进入比赛" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "刷新状态" }));
  expect(await screen.findByRole("link", { name: "进入比赛" })).toHaveAttribute(
    "href",
    "/private-tools/cee/matches/test-match/player"
  );
  expect(fetch).toHaveBeenCalledWith(
    "/api/cee/organizer-matches/test-match/application",
    expect.objectContaining({ method: "GET", credentials: "same-origin", cache: "no-store" })
  );
});

it("assigned capture has only a passive preview and never connects a presence socket", async () => {
  const fetch = vi.fn().mockImplementation(async (path: string) =>
    path.endsWith("/application")
      ? Response.json({
          sealed: true,
          accepting: false,
          canReadCapture: true,
          application: {
            requestedRole: "capture",
            status: "approved",
            seatId: "do-not-render-seat",
          },
        })
      : Response.json({ matchId: "test-match", revision: 1, phase: "open", scores: [] })
  );
  const socket = vi.fn();
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("WebSocket", socket);
  mount(paths.apply);
  expect(await screen.findByText("已指定为直播账号")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "进入比赛" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("link", { name: "打开只读转播" }));
  expect(await screen.findByRole("region", { name: "赛事直播" })).toBeInTheDocument();
  expect(fetch).toHaveBeenCalledWith(
    "/api/cee/private-matches/test-match/capture-readout",
    expect.objectContaining({ credentials: "same-origin", cache: "no-store" })
  );
  expect(socket).not.toHaveBeenCalled();
});

it("does not treat approval alone as a current caster assignment and clears a revoked link", async () => {
  const capture = {
    sealed: true,
    accepting: false,
    application: { requestedRole: "capture", status: "approved" },
  };
  const renderResponse = (capability?: boolean) => async () =>
    Response.json({
      ...capture,
      ...(capability === undefined ? {} : { canReadCapture: capability }),
    });
  const fetch = vi
    .fn()
    .mockImplementationOnce(renderResponse())
    .mockImplementationOnce(renderResponse(true))
    .mockImplementationOnce(renderResponse(false));
  vi.stubGlobal("fetch", fetch);
  mount(paths.apply);
  expect(await screen.findByText("主播资格已审核")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "打开只读转播" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "进入比赛控制台" })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "刷新状态" }));
  expect(await screen.findByText("已指定为直播账号")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "打开只读转播" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "刷新状态" }));
  expect(await screen.findByText(/目前没有转播权限/u)).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "打开只读转播" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "进入比赛控制台" })).not.toBeInTheDocument();
});

it("keeps the sealed organizer control link regardless of caster capability", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json({
        title: "Fixture",
        revision: 4,
        sealed: true,
        seatLimit: 2,
        teamIds: ["team-1", "team-2"],
        applications: [],
        canReadCapture: false,
      })
    )
  );
  mount(paths.manage);
  expect(await screen.findByRole("link", { name: "进入比赛控制台" })).toHaveAttribute(
    "href",
    "/private-tools/cee/matches/test-match/organizer"
  );
  expect(screen.queryByRole("link", { name: "打开只读转播" })).not.toBeInTheDocument();
});

it("staff approval and revocation use roster revision without assigning a team", async () => {
  let status = "pending";
  let revision = 4;
  const fetch = vi.fn().mockImplementation(async (_path: string, options: RequestInit) => {
    if (options.method === "POST") {
      status = status === "pending" ? "approved" : "revoked";
      revision++;
    }
    return Response.json({
      title: "Fixture",
      revision,
      sealed: false,
      seatLimit: 2,
      teamIds: ["team-1", "team-2"],
      applications: [
        { applicationId: "staff-only", requestedRole: "referee", label: "场控", status },
      ],
    });
  });
  vi.stubGlobal("fetch", fetch);
  mount(paths.manage);
  const approve = await screen.findByRole("button", { name: "任命" });
  expect(screen.queryByRole("combobox", { name: "分配队伍" })).not.toBeInTheDocument();
  fireEvent.click(approve);
  fireEvent.click(await screen.findByRole("button", { name: "撤销裁判职务" }));
  expect(await screen.findByText("职务已撤销")).toBeInTheDocument();
  const writes = fetch.mock.calls.filter(([, opts]) => opts.method === "POST");
  expect(writes.map(([path, opts]) => [path, opts.body])).toEqual([
    [
      "/api/cee/organizer-matches/test-match/applications/review",
      JSON.stringify({ applicationId: "staff-only", decision: "approve", expectedRevision: 4 }),
    ],
    [
      "/api/cee/organizer-matches/test-match/applications/review",
      JSON.stringify({ applicationId: "staff-only", decision: "revoke", expectedRevision: 5 }),
    ],
  ]);
  expect(screen.getByRole("button", { name: "锁定名单" })).toBeDisabled();
});
