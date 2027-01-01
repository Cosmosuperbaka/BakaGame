import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CEETournamentMatchEntry, CEETournamentView } from "@bakagame/shared";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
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
