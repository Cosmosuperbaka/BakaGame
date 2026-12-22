import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { createCEEPrivateMatchEnrollmentRoutes } from "./CEEPrivateMatchEnrollmentRoutes";
import { decodePrivateDuelView, privateDuelTeamNames } from "@/lib/CEEPrivateDuelView";
import { normalizedTeamNames, readNamedTeams } from "@/lib/CEETournamentTeams";
afterEach(() => vi.unstubAllGlobals());
const base = "/api/cee/organizer-matches/m";
const root = () =>
  render(
    <RouterProvider
      router={createMemoryRouter(createCEEPrivateMatchEnrollmentRoutes(true), {
        initialEntries: ["/private-tools/cee/matches/m/enrollment"],
      })}
    />
  );
function roster() {
  const teams = ["春风队", "星海队", "花火队"].map((label, i) => ({
    id: "team-" + (i + 1),
    label,
  }));
  return {
    title: "邀请赛",
    revision: 7,
    sealed: false,
    seatLimit: 6,
    teamIds: teams.map((t) => t.id),
    teams,
    clueKeys: ["gender", "year"],
    applications: [
      {
        applicationId: "entry-a",
        label: "小橘",
        status: "approved",
        requestedRole: "player",
        teamId: "team-2",
      },
    ],
  };
}
it("retains stable seat IDs and commits all edited team names using the fetched revision", async () => {
  const data = roster();
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      if (init.method === "POST") {
        if (typeof init.body !== "string") throw new Error("Expected JSON request body");
        const body = JSON.parse(init.body);
        calls.push({ url, body });
        data.revision++;
        data.teams = (body.teamNames as string[]).map((label, i) => ({
          id: "team-" + (i + 1),
          label,
        }));
        data.teamIds = data.teams.map((t) => t.id);
      }
      return Response.json(data);
    })
  );
  root();
  const team = await screen.findByLabelText("第 2 队名称");
  expect(team).toHaveValue("星海队");
  fireEvent.change(team, { target: { value: "苍蓝队" } });
  fireEvent.click(screen.getByRole("button", { name: "添加队伍" }));
  fireEvent.change(screen.getByLabelText("第 4 队名称"), { target: { value: "白露队" } });
  fireEvent.click(screen.getByRole("button", { name: "保存队伍" }));
  await waitFor(() =>
    expect(calls).toEqual([
      {
        url: base + "/teams",
        body: { teamNames: ["春风队", "苍蓝队", "花火队", "白露队"], expectedRevision: 7 },
      },
    ])
  );
  expect(await screen.findByLabelText("第 4 队名称")).toHaveValue("白露队");
  expect(screen.getByLabelText("小橘")).toHaveTextContent("苍蓝队");
  expect(screen.queryByText("team-2")).not.toBeInTheDocument();
});
it("posts exactly the chosen clue list and displays sealed rules read-only", async () => {
  const data = roster();
  const calls: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      if (init.method === "POST") {
        if (typeof init.body !== "string") throw new Error("Expected JSON request body");
        const body = JSON.parse(init.body);
        calls.push([url, body]);
        data.clueKeys = body.clueKeys;
        data.revision++;
        data.sealed = true;
      }
      return Response.json(data);
    })
  );
  root();
  fireEvent.click(await screen.findByRole("switch", { name: "年份" }));
  fireEvent.click(screen.getByRole("switch", { name: "声优" }));
  fireEvent.click(screen.getByRole("button", { name: "保存公开线索" }));
  await waitFor(() =>
    expect(calls).toEqual([
      [base + "/clues", { clueKeys: ["gender", "voiceActors"], expectedRevision: 7 }],
    ])
  );
  await screen.findByText("名单已锁定");
  expect(screen.queryByRole("switch")).toBeNull();
  expect(screen.queryByRole("button", { name: "保存队伍" })).toBeNull();
  expect(screen.getAllByText("公开")).toHaveLength(2);
});
it("validates named teams and reads an authoritative duel roster without using identifiers", () => {
  expect(normalizedTeamNames([" 太阳 ", "月亮"])).toEqual(["太阳", "月亮"]);
  expect(normalizedTeamNames(["ａｂ", "AB"])).toBeNull();
  expect(readNamedTeams(["team-1"], [{ id: "wrong", label: "X" }])).toBeNull();
  const view = decodePrivateDuelView({
    phase: "finished",
    scores: [3, 2],
    winner: 0,
    overtimeMode: "race",
    overtimeBlock: 0,
    overtimeTotal: [0, 0],
    teamNames: ["八重樱", "月亮"],
  });
  expect(view && privateDuelTeamNames(view)).toEqual(["八重樱", "月亮"]);
});
