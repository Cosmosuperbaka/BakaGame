import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import type { PodiumSide } from "@/lib/tournament/Podium";
import { CEETournamentPodium } from "./CEETournamentPodium";

const side = (name: string, own = false): PodiumSide => ({
  id: name,
  name,
  members: [`${name}一`, `${name}二`],
  own,
});
const show = (third: PodiumSide[]) => {
  render(
    <CEETournamentPodium
      steps={[
        { rank: 1, sides: [side("甲队")], note: "5 胜 0 负" },
        { rank: 2, sides: [side("乙队", true)], note: "4 胜 1 负" },
        { rank: 3, sides: third, note: null },
      ]}
    />
  );
  return screen.getAllByRole("listitem").map((step) => within(step));
};

it("台阶上写名次，几胜几负写在下面；独占一级的列出队员，本人那一方标出来", () => {
  const [first, second] = show([side("丙队")]);
  expect(first!.getByText("冠军：")).toBeInTheDocument();
  expect(first!.getByText("1")).toBeInTheDocument();
  expect(first!.getByText("5 胜 0 负")).toBeInTheDocument();
  expect(first!.queryByText("我方")).toBeNull();
  expect(second!.getByText("乙队一、乙队二")).toBeInTheDocument();
  expect(second!.getByText("我方")).toBeInTheDocument();
});

it("并列的只写名字，多了只报数，本人那一方总看得到：站得不会比冠军高", () => {
  const [, , third] = show([side("丙队"), side("丁队"), side("戊队"), side("己队", true)]);
  expect(third!.getByText("己队")).toBeInTheDocument();
  expect(third!.getByText("丙队")).toBeInTheDocument();
  expect(third!.queryByText("丁队")).toBeNull();
  expect(third!.queryByText(/丙队一/)).toBeNull();
  expect(third!.getByText("等 4 队")).toBeInTheDocument();
});
