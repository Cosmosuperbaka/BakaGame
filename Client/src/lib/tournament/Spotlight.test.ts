import { expect, it } from "vitest";
import type { CEETournamentMatchEntry } from "@bakagame/shared";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { spotlightMatches, upcomingMatches } from "./Spotlight";

const match = (id: string, status: CEETournamentMatchEntry["status"], startAt: number) =>
  ({ id, status, startAt }) as CEETournamentMatchEntry;

it("分成正在打的与接下来的，都按开打的先后；打完的与等裁定的不在内", () => {
  const { live, next } = spotlightMatches([
    match("后天", "waiting", 300),
    match("打完", "done", 10),
    match("过期", "expired", 20),
    match("明天", "waiting", 200),
    match("正在打乙", "live", 100),
    match("正在打甲", "live", 90),
  ]);
  expect(live.map(({ id }) => id)).toEqual(["正在打甲", "正在打乙"]);
  expect(next.map(({ id }) => id)).toEqual(["明天", "后天"]);
});

it("打完的最近的在前，到时没分出胜负的也算在内", () => {
  const { past } = spotlightMatches([
    match("昨天", "done", 10),
    match("到时没打完", "expired", 30),
    match("今早", "done", 20),
    match("正在打", "live", 40),
  ]);
  expect(past.map(({ id }) => id)).toEqual(["到时没打完", "今早", "昨天"]);
});

it("公开预告按预排与正式场次开打时间混排，预排只指向场次，转正后只列一次", () => {
  const { view } = tournamentScene("playoffs");
  const node = view.stages
    .flatMap(({ nodes }) => nodes)
    .find(({ status }) => status === "pending")!;
  const plan = { id: "reserved", title: "决赛", startAt: 200, endAt: 260, draft: null, crew: null };
  const waiting = [
    { ...match("later", "waiting", 300), nodeId: null },
    { ...match("first", "waiting", 100), nodeId: "held" },
  ];
  const nodes = [
    { ...node, plan },
    {
      ...node,
      id: "another",
      status: "undrawn" as const,
      plan: { ...plan, id: "draw", startAt: 250 },
    },
    { ...node, id: "held", status: "scheduled" as const, matchId: "first", plan },
    { ...node, id: "bye", status: "bye" as const, plan },
    { ...node, id: "skipped", status: "skipped" as const, plan },
    { ...node, id: "unplanned" },
  ];
  expect(upcomingMatches(waiting, [{ nodes }])).toEqual([
    { matchId: "first", nodeId: "held" },
    { matchId: null, nodeId: node.id },
    { matchId: null, nodeId: "another" },
    { matchId: "later", nodeId: null },
  ]);
});
