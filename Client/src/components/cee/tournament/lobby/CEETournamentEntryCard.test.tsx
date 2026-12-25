import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import type { CEETournamentListEntry } from "@bakagame/shared";
import { expect, it } from "vitest";
import { tournamentPath, tournamentWatchPath } from "@/lib/tournament/Labels";
import { lobbyScene } from "@/stories/fixtures/CEETournament";
import { CEETournamentEntryCard } from "./CEETournamentEntryCard";

const running = lobbyScene().lobby.tournaments.find(({ playing }) => playing)!;
const show = (entry: CEETournamentListEntry) =>
  render(
    <MemoryRouter>
      <ul>
        <CEETournamentEntryCard entry={entry} />
      </ul>
    </MemoryRouter>
  );

it("还在进行的赛事不显示冠军：某个阶段的头名先定了，也不是整个赛事的冠军", () => {
  show({
    ...running,
    tracks: [{ title: null, finishers: [{ rank: 1, name: "林间", members: [], points: null }] }],
  });
  expect(screen.getByRole("article")).toHaveTextContent(running.title);
  expect(screen.queryByText("林间")).toBeNull();
});

it("有对局在打时写出谁对谁、几比几，点那一半直接去观战", () => {
  const playing = running.playing!;
  show({ ...running, live: 3 });
  const [overview, match] = screen.getAllByRole("link");
  expect(overview).toHaveAttribute("href", tournamentPath(running.id));
  expect(match).toHaveAttribute("href", tournamentWatchPath(running.id, playing.matchId));
  for (const text of [...playing.names, ...playing.scores.map(String)])
    expect(within(match!).getAllByText(text).length).toBeGreaterThan(0);
  expect(match).toHaveTextContent("另有 2 场正在打");
});

it("不收报名的写明，正在进行的也写", () => {
  const closed = { ...running, duties: [], registration: "closed" as const, applying: false };
  const { unmount } = show(closed);
  expect(screen.getAllByRole("link")[0]).toHaveTextContent("进行中 · 不收报名");
  unmount();
  show({
    ...closed,
    phase: "upcoming",
    startAt: Date.now() + 3 * 3_600_000,
    live: 0,
    playing: null,
  });
  expect(screen.getByRole("link")).toHaveTextContent(/3 小时后开始 · 不收报名/);
});

it("没有对局在打时只有赛事这一个入口", () => {
  show({ ...running, live: 0, playing: null });
  expect(screen.getAllByRole("link")).toHaveLength(1);
  expect(screen.queryByText("观战")).toBeNull();
});
