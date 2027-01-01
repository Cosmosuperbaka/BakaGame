import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CEETournamentMatchEntry, CEETournamentView } from "@bakagame/shared";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { tournamentEntrants } from "@/lib/tournament/Entrants";
import { CEETournamentIntervalScreen } from "./CEETournamentIntervalScreen";

const now = Date.UTC(2027, 0, 1, 12);
const { view: fixture } = tournamentScene("finished");
const base: CEETournamentView = { ...fixture, phase: "running", open: true, matches: [] };
const original = fixture.matches.find((match) => match.result && match.entrantIds.length === 2)!;
const [left, right] = original.entrantIds;
const played: CEETournamentMatchEntry = {
  ...original,
  title: "先打完的比赛",
  bestOf: 1,
  result: {
    ...original.result!,
    reason: "played",
    endedAt: now - 1000,
    ranking: [[right!], [left!]],
    games: [{ scores: [12, 18], extra: null }],
  },
};
const waiting: CEETournamentMatchEntry = {
  ...original,
  id: "next",
  title: "下一轮决赛",
  status: "waiting",
  result: null,
  begun: false,
  live: null,
  startAt: now + 60001,
  endAt: now + 3600000,
};

describe("场间转播", () => {
  it("只播最后完赛的正式排名和比分，不跟着席位和开赛先后走", () => {
    const recent = {
      ...played,
      id: "last",
      title: "上一轮决赛",
      result: { ...played.result!, endedAt: now },
    };
    render(
      <CEETournamentIntervalScreen
        view={{ ...base, matches: [recent, waiting, played] }}
        now={now}
      />
    );
    const result = within(screen.getByRole("region", { name: "上一场赛果" }));
    expect(result.getByText(/上一轮决赛/)).toBeInTheDocument();
    expect(screen.queryByText(/先打完的比赛/)).toBeNull();
    const rows = result.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("18");
    expect(rows[1]).toHaveTextContent("12");
    expect(screen.getByText("01:01")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("候场倒计时向上取整，到点等开赛，开赛后跟随公开赛况", () => {
    const view = { ...base, matches: [waiting] };
    const { rerender } = render(
      <CEETournamentIntervalScreen view={view} now={waiting.startAt - 1} />
    );
    expect(screen.getByText("00:01")).toBeInTheDocument();
    rerender(<CEETournamentIntervalScreen view={view} now={waiting.startAt + 5000} />);
    expect(screen.getByText("等待开赛")).toBeInTheDocument();
    rerender(
      <CEETournamentIntervalScreen
        view={{ ...view, matches: [{ ...waiting, status: "live", begun: true }] }}
        now={waiting.startAt + 6000}
      />
    );
    expect(screen.getByText("直播中")).toBeInTheDocument();
    expect(screen.queryByText("等待开赛")).toBeNull();
  });

  it("场间展示更早的预排，不假定对手，过期后改播接下来的正式对局", () => {
    const stage = base.stages.find(({ nodes }) => nodes.length > 0)!;
    const plan = {
      id: "planned",
      title: "待定半决赛",
      startAt: now + 10_000,
      endAt: now + 60_000,
      crew: null,
      draft: null,
    };
    const node = { ...stage.nodes[0]!, status: "pending" as const, matchId: null, plan };
    const view = {
      ...base,
      stages: [{ ...stage, nodes: [node], draws: [] }],
      matches: [{ ...waiting, nodeId: null }],
    };
    const { rerender } = render(<CEETournamentIntervalScreen view={view} now={now} />);
    expect(screen.getByText(/参赛方待定/)).toBeInTheDocument();
    expect(screen.getByText(/待定半决赛/)).toBeInTheDocument();
    expect(screen.getByText("00:10")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<CEETournamentIntervalScreen view={view} now={plan.endAt} />);
    expect(screen.queryByText(/待定半决赛/)).toBeNull();
    expect(screen.getByText(/下一轮决赛/)).toBeInTheDocument();
  });

  it("两方各写各的名字，开赛后比分跟在自己的名字旁边", () => {
    const entrants = tournamentEntrants(base);
    const names = [left!, right!].map((id) => entrants.get(id)!.name);
    const { rerender } = render(
      <CEETournamentIntervalScreen view={{ ...base, matches: [waiting] }} now={now} />
    );
    const preview = within(screen.getByRole("region", { name: "转播预告" }));
    for (const name of names) expect(preview.getByText(name)).toBeInTheDocument();
    const live: CEETournamentMatchEntry = {
      ...waiting,
      status: "live",
      begun: true,
      live: {
        question: 2,
        game: 1,
        betweenGames: false,
        wins: [0, 0],
        scores: [7, 3],
        ranks: [1, 2],
        extra: null,
      },
    };
    rerender(
      <CEETournamentIntervalScreen view={{ ...base, matches: [live] }} now={waiting.startAt} />
    );
    expect(preview.getByText(names[0]!).closest("p")).toHaveTextContent(`${names[0]}7`);
    expect(preview.getByText(names[1]!).closest("p")).toHaveTextContent(`${names[1]}3`);
    expect(preview.getByText("第 2 题")).toBeInTheDocument();
  });

  it("直播抽签优先于更晚的对局，开始后显示公开进度", () => {
    const { view } = tournamentScene("drawPlanned");
    const stage = view.stages.find((entry) =>
      entry.draws.some((draw) => draw.status === "scheduled")
    )!;
    const draw = { ...stage.draws.find((entry) => entry.status === "scheduled")!, at: now + 20000 };
    const scheduled = { ...base, stages: [{ ...stage, draws: [draw] }], matches: [waiting] };
    const { rerender } = render(<CEETournamentIntervalScreen view={scheduled} now={now} />);
    expect(screen.getByText("直播抽签")).toBeInTheDocument();
    expect(screen.getByText("00:20")).toBeInTheDocument();
    rerender(
      <CEETournamentIntervalScreen
        view={{
          ...scheduled,
          stages: [{ ...stage, draws: [{ ...draw, status: "drawing", revealed: 1 }] }],
        }}
        now={now + 20000}
      />
    );
    expect(screen.getByText(/已揭晓 1/)).toBeInTheDocument();
  });

  it("未排时间时只播锁定且已确定的公开对阵，排好后优先播倒计时", () => {
    const stage = base.stages.find(({ nodes }) => nodes.length > 0)!;
    const ready = {
      ...stage.nodes[0]!,
      status: "ready" as const,
      matchId: null,
      slots: [left!, right!].map((entrantId) => ({ entrantId, source: null })),
    };
    const nodes = [
      ready,
      { ...ready, id: "waiting-draw", status: "undrawn" as const },
      { ...ready, id: "not-known", slots: [ready.slots[0]!, { entrantId: null, source: null }] },
      { ...ready, id: "bye", status: "bye" as const },
      { ...ready, id: "already", matchId: "arranged" },
    ];
    const view = {
      ...base,
      locked: true,
      matches: [played],
      stages: [{ ...stage, nodes, draws: [] }],
    };
    const { rerender } = render(<CEETournamentIntervalScreen view={view} now={now} />);
    const box = within(screen.getByRole("list", { name: "已确定对阵" }));
    expect(box.getAllByRole("listitem")).toHaveLength(1);
    const entrants = tournamentEntrants(view);
    for (const id of [left!, right!])
      expect(box.getByText(entrants.get(id)!.name)).toBeInTheDocument();
    expect(screen.getByText("开赛时间待定")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "上一场赛果" })).toBeInTheDocument();
    for (const changes of [
      { open: false },
      { locked: false },
      { phase: "finished" as const },
      { matches: [played, waiting] },
    ]) {
      rerender(<CEETournamentIntervalScreen view={{ ...view, ...changes }} now={now} />);
      expect(screen.queryByRole("list", { name: "已确定对阵" })).toBeNull();
    }
    expect(screen.getByText("01:01")).toBeInTheDocument();
  });

  it("同阶段有多场时说明未列出的场数，混战保留各方名称", () => {
    const { view } = tournamentScene("drawn");
    const { rerender } = render(<CEETournamentIntervalScreen view={view} now={now} />);
    expect(
      within(screen.getByRole("list", { name: "已确定对阵" })).getAllByRole("listitem")
    ).toHaveLength(4);
    expect(screen.getByText("本阶段另有 2 场对阵已确定")).toBeInTheDocument();
    const { view: brawl } = tournamentScene("brawls");
    rerender(<CEETournamentIntervalScreen view={brawl} now={now} />);
    const node = brawl.stages.flatMap((s) => s.nodes).find((n) => n.status === "ready")!;
    const entrants = tournamentEntrants(brawl);
    const row = within(screen.getByRole("list", { name: "已确定对阵" })).getByRole("listitem");
    for (const { entrantId } of node.slots)
      expect(row).toHaveTextContent(entrants.get(entrantId!)!.name);
  });

  it("未公开或尚未安排赛程时不展示隐藏对阵，全部完赛时保留最后一场", () => {
    const { rerender } = render(
      <CEETournamentIntervalScreen
        view={{ ...base, open: false, matches: [played, waiting] }}
        now={now}
      />
    );
    expect(screen.getByText("赛程待公布")).toBeInTheDocument();
    expect(screen.queryByText(/先打完的比赛|下一轮决赛/)).toBeNull();
    rerender(
      <CEETournamentIntervalScreen
        view={{ ...base, phase: "finished", matches: [played] }}
        now={now}
      />
    );
    expect(screen.getByText("本届赛事已结束")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "上一场赛果" })).toBeInTheDocument();
  });
});
