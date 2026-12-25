import { describe, expect, it } from "vitest";
import type { CEETournamentStarRules } from "@bakagame/shared";
import { CEE_TOURNAMENT_STAR_LIMITS } from "@bakagame/shared/values";
import { chronicleView } from "@/stories/fixtures/CEETournamentChronicles";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { giveStars, missingStars, starCandidates, starRows, starTitles, toggleStar } from "./Stars";

const host = (...memberIds: string[]) => ({ by: "host" as const, memberIds });
const DATA: CEETournamentStarRules = { MVP: { by: "data" }, EVP: { by: "data" } };

describe("公布了的奖项", () => {
  const { view } = tournamentScene("finished");

  it("MVP 在前，带上名字、队伍与数据；名单上找不到的人略过", () => {
    const [mvp, ...evps] = starRows({ ...view, stars: [...view.stars].reverse() });
    const winner = view.players.find(({ id }) => id === mvp!.id)!;
    expect(mvp).toMatchObject({
      title: "MVP",
      name: winner.label,
      team: view.teams.find(({ id }) => id === winner.teamId)!.name,
      total: { rating: expect.any(Number) },
    });
    expect(evps.map(({ title }) => title)).toEqual(evps.map(() => "EVP"));
    expect(evps).toHaveLength(view.stars.length - 1);
    expect(starTitles(view).get(mvp!.id)).toBe("MVP");
    const gone = { ...view, players: view.players.filter(({ id }) => id !== mvp!.id) };
    expect(starRows(gone).map(({ title }) => title)).not.toContain("MVP");
  });

  it("往届的照记录写，没有数据", () => {
    const rows = starRows(chronicleView("trios"));
    expect(rows.map(({ title }) => title)).toEqual(["MVP", ...Array<string>(5).fill("EVP")]);
    expect(rows.every(({ total }) => total === null)).toBe(true);
  });

  it("挑人时打过的按 Rating 从高到低，没打过的排在后面", () => {
    const [first, second, ...rest] = view.players;
    const total = { matches: 1, stats: view.stars[0]!.total!.stats };
    const totals = [
      { memberId: second!.id, rating: 1.4, ...total },
      { memberId: "gone", rating: 1.2, ...total },
      { memberId: first!.id, rating: 0.8, ...total },
    ];
    const candidates = starCandidates(view, totals);
    expect(candidates.map(({ id, rating }) => [id, rating])).toEqual([
      [second!.id, 1.4],
      [first!.id, 0.8],
      ...rest.map(({ id }) => [id, null]),
    ]);
  });
});

describe("手动颁发", () => {
  it("MVP 只有一位，换成新点的；再点一下就拿掉", () => {
    const rules = { ...DATA, MVP: host("a") };
    expect(toggleStar(rules, "MVP", "b").MVP).toEqual(host("b"));
    expect(toggleStar(rules, "MVP", "a").MVP).toEqual(host());
    expect(toggleStar(DATA, "MVP", "a")).toBe(DATA);
  });

  it("EVP 可以好几位，到了上限就不再加；得了 MVP 的从 EVP 里拿掉", () => {
    const rules = { MVP: host(), EVP: host("a", "b") };
    expect(toggleStar(rules, "EVP", "c").EVP).toEqual(host("a", "b", "c"));
    expect(toggleStar(rules, "MVP", "a")).toEqual({ MVP: host("a"), EVP: host("b") });
    const full = Array.from({ length: CEE_TOURNAMENT_STAR_LIMITS.EVP }, (_, index) => `p${index}`);
    const packed = { ...rules, EVP: host(...full) };
    expect(toggleStar(packed, "EVP", "c")).toBe(packed);
  });

  it("改成手动时填上的几位，也不会既是 MVP 又是 EVP", () => {
    const evp = { ...DATA, EVP: host("a", "b") };
    expect(giveStars(evp, "MVP", ["a"])).toEqual({ MVP: host("a"), EVP: host("b") });
    expect(giveStars({ ...DATA, MVP: host("a") }, "EVP", ["a", "b"]).EVP).toEqual(host("b"));
    expect(giveStars(DATA, "EVP", ["a", "b"])).toEqual(evp);
  });

  it("说好手动颁却没挑人的才算缺", () => {
    expect(missingStars(DATA)).toEqual([]);
    expect(missingStars({ MVP: host(), EVP: host("a") })).toEqual(["MVP"]);
    expect(missingStars({ MVP: { by: "none" }, EVP: host() })).toEqual(["EVP"]);
  });
});
