import { describe, expect, it } from "vitest";
import type { CEETournamentStanding } from "@bakagame/shared";
import type { TournamentEntrant } from "./Entrants";
import { boardPodium, chroniclePodium, finisherPodium } from "./Podium";

const row = (id: string, from: number, settled = true, wins = 3): CEETournamentStanding => ({
  entrantId: id,
  stageId: "s",
  from,
  to: from,
  settled,
  wins,
  losses: 1,
  gameWins: 0,
  gameLosses: 0,
});
const entrants = new Map<string, TournamentEntrant>(
  ["甲", "乙", "丙", "丁"].map((id) => [
    id,
    { id, name: `${id}队`, members: [`${id}一`, `${id}二`] },
  ])
);
const names = (steps: ReturnType<typeof boardPodium>) =>
  steps.map(({ rank, sides, note }) => [rank, sides.map(({ name }) => name), note]);

describe("领奖台", () => {
  it("并列的站在同一级，第四名起不上台；说法不一样时台阶上不写", () => {
    const rows = [row("甲", 1), row("乙", 2), row("丙", 3), row("丁", 3, true, 2), row("戊", 5)];
    expect(names(boardPodium({ rows }, entrants, new Set()))).toEqual([
      [1, ["甲队"], "3 胜 1 负"],
      [2, ["乙队"], "3 胜 1 负"],
      [3, ["丙队", "丁队"], null],
    ]);
  });

  it("冠军还没决出时没有；离开名单的写明已离开，本人的一方标出来", () => {
    expect(boardPodium({ rows: [row("甲", 1, false), row("丙", 3)] }, entrants, new Set())).toEqual(
      []
    );
    const [first, second] = boardPodium(
      { rows: [row("走了", 1), row("乙", 2)] },
      entrants,
      new Set(["乙"])
    );
    expect(first!.sides[0]).toMatchObject({ name: "已离开", own: false });
    expect(second!.sides[0]!.own).toBe(true);
  });

  it("往届记录写决赛的得分，换过人的写当时出场的几个", () => {
    const place = { lineup: null, points: null, note: null };
    const steps = chroniclePodium(
      {
        places: [
          { ...place, rank: 1, entrantId: "甲", points: 104, lineup: ["乙"] },
          { ...place, rank: 2, entrantId: "乙" },
        ],
      },
      entrants
    );
    expect(steps[0]).toMatchObject({ note: "104 分", sides: [{ members: ["乙队"] }] });
    expect(steps[1]).toMatchObject({ note: null, sides: [{ members: ["乙一", "乙二"] }] });
  });

  it("大厅条目里得分一样的并列只写一次", () => {
    const finisher = (name: string, rank: number, points: number) => ({
      name,
      rank,
      points,
      members: [],
    });
    expect(
      names(finisherPodium([finisher("甲", 1, 42), finisher("乙", 3, 17), finisher("丙", 3, 17)]))
    ).toEqual([
      [1, ["甲"], "42 分"],
      [3, ["乙", "丙"], "17 分"],
    ]);
  });
});
