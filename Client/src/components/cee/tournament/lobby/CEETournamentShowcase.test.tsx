import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it } from "vitest";
import type { CEETournamentListEntry } from "@bakagame/shared";
import { tournamentPath } from "@/lib/tournament/Labels";
import { chronicleEntries } from "@/stories/fixtures/CEETournamentChronicles";
import { CEETournamentShowcase } from "./CEETournamentShowcase";

const show = (entries: CEETournamentListEntry[]) => {
  render(
    <MemoryRouter>
      <CEETournamentShowcase entries={entries} />
    </MemoryRouter>
  );
  const cards = screen.getAllByRole("article");
  return cards.map((card) => within(card));
};
const [year, duels, league] = chronicleEntries() as [
  CEETournamentListEntry,
  CEETournamentListEntry,
  CEETournamentListEntry,
];

it("最近的一届摆出领奖台，第四名起写在台下；点标题进赛事页", () => {
  const [lead, other] = show([year, league]);
  expect(lead!.getByRole("link", { name: year.title })).toHaveAttribute(
    "href",
    tournamentPath(year.id)
  );
  const [podium, rest] = lead!.getAllByRole("list");
  expect(within(podium!).getAllByRole("listitem")).toHaveLength(3);
  expect(podium).toHaveTextContent("105 分");
  expect(within(rest!).getAllByRole("listitem")).toHaveLength(5);
  // 后面几届的冠军带上队员。
  const { name, members } = league.tracks[0]!.finishers[0]!;
  expect(other!.getByText(name)).toBeInTheDocument();
  expect(other!.getByText(members.join("、"))).toBeInTheDocument();
});

it("没决出冠军的不占一张卡，一届一行排在后面；最近的一届照样最大", () => {
  const cards = show([duels, year, league]);
  expect(cards).toHaveLength(2);
  expect(document.querySelector("[data-lead]")).toHaveTextContent(year.title);
  const row = screen.getByRole("link", { name: new RegExp(duels.title) });
  expect(row).toHaveTextContent("没有决出冠军");
  // 这一页没有年月分组，日期写全；整页都是官方的，不再标。
  expect(row).toHaveTextContent("2026年6月13日 – 18日");
  expect(row).not.toHaveTextContent("官方");
  expect(row.closest("article")).toBeNull();
});

it("几条赛程的各写名字，不共用一座领奖台", () => {
  const [lead] = show([
    {
      ...year,
      tracks: [
        { ...league.tracks[0]!, title: "团队赛" },
        { ...year.tracks[0]!, title: "个人赛" },
      ],
    },
  ]);
  expect(lead!.getByRole("heading", { name: "团队赛" })).toBeInTheDocument();
  expect(lead!.getByRole("heading", { name: "个人赛" })).toBeInTheDocument();
  expect(document.querySelector(".cee-podium")).toBeNull();
});
