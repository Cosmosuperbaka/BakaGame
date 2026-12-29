import { describe, expect, it } from "vitest";
import type { CEETournamentMemberView, CEETournamentView } from "@bakagame/shared";
import { matchScene, tournamentScene } from "@/stories/fixtures/CEETournament";
import { tournamentEntrants } from "./Entrants";
import {
  finalEntrants,
  finalOwnIds,
  formatSeatMember,
  formatSubstitutionPair,
  isWrongSubQq,
  liveSubstituteSides,
  matchSubstituteSides,
  subQqProblem,
  substituteCandidates,
  substitutionTagByEntrant,
} from "./Substitutions";

describe("单场替补工具", () => {
  const { view } = tournamentScene("playoffs", "manager");
  const entrants = tournamentEntrants(view);

  it("推导开打前各席原选手与当前替补，排除本场占席成员", () => {
    const match = view.matches.find(
      (entry) => !entry.exhibition && view.teams.some((team) => team.id === entry.entrantIds[0])
    )!;
    const teamId = match.entrantIds[0]!;
    const originals = view.players.filter((player) => player.teamId === teamId);
    const [first] = originals;
    const outside = view.members.find(
      (member) => member.awaiting === null && !originals.some((p) => p.id === member.id)
    )!;
    const withSub = {
      ...match,
      substitutions: [
        {
          originalId: first!.id,
          originalLabel: first!.label,
          memberId: outside.id,
          label: outside.label,
          entrantId: teamId,
        },
      ],
    };
    const sides = matchSubstituteSides(view, withSub, entrants);
    const side = sides.find((entry) => entry.entrantId === teamId)!;
    expect(side.seats[0]).toMatchObject({
      originalId: first!.id,
      originalLabel: first!.label,
      replacement: { memberId: outside.id, label: outside.label },
    });

    const members: CEETournamentMemberView[] = [
      ...view.members,
      {
        id: "awaiting-1",
        label: "没登录的",
        awaiting: "123456",
        player: "approved",
        staff: [],
        teamId: null,
        teamWish: null,
        seated: false,
        creator: false,
      },
    ];
    const forOther = substituteCandidates(members, view.teams, sides, originals[1]!.id);
    expect(forOther.some((c) => c.id === first!.id)).toBe(false);
    expect(forOther.some((c) => c.id === outside.id)).toBe(false);
    expect(forOther.some((c) => c.id === "awaiting-1")).toBe(false);
  });

  it("实时视图构造席位并透传 original 与 online", () => {
    const match = matchScene("before");
    const [first, second] = match.seats;
    const altered = {
      ...match,
      seats: [
        {
          ...first!,
          id: "temp-sub",
          label: "小岚",
          original: { id: first!.id, label: first!.label },
          online: true,
        },
        second!,
      ],
    };
    const sides = liveSubstituteSides(altered);
    expect(sides[0]!.seats[0]).toMatchObject({
      originalId: first!.id,
      originalLabel: first!.label,
      replacement: { memberId: "temp-sub", label: "小岚" },
      online: true,
    });
  });

  it("校验 QQ 号输入与格式化文案", () => {
    expect(isWrongSubQq("1234", "")).toBe(false);
    expect(isWrongSubQq("1234", "替补")).toBe(true);
    expect(isWrongSubQq("12a", "")).toBe(true);
    expect(subQqProblem("")).toBe("请填写替补的 QQ 号");
    expect(subQqProblem("1234")).toBe("QQ 号是 5 到 11 位数字");
    expect(subQqProblem("12345678")).toBeNull();
    expect(formatSubstitutionPair({ label: "小岚", originalLabel: "雾切" })).toBe("小岚 代 雾切");
    expect(formatSeatMember({ label: "小岚", original: { label: "雾切" } }, "雾切")).toBe(
      "替补 小岚"
    );
    expect(formatSeatMember({ label: "小岚", original: { label: "雾切" } }, "青空队")).toBe(
      "小岚（代 雾切）"
    );
    const tags = substitutionTagByEntrant([
      { originalId: "a", originalLabel: "A", memberId: "s1", label: "替一", entrantId: "t1" },
      { originalId: "b", originalLabel: "B", memberId: "s2", label: "替二", entrantId: "t2" },
      { originalId: "c", originalLabel: "C", memberId: "s3", label: "替三", entrantId: "t2" },
    ]);
    expect(tags.get("t1")).toBe("替一");
    expect(tags.get("t2")).toBe("2 人替补");
  });

  it("整届结束按 players[].successor 替换最终名次归属与我方高亮", () => {
    const base: Pick<CEETournamentView, "players" | "teams"> = {
      teams: [{ id: "t1", name: "甲队" }],
      players: [
        { id: "p1", label: "原队员", teamId: "t1", successor: { id: "s1", label: "新队员" } },
        { id: "p2", label: "原个人", teamId: null, successor: { id: "s1", label: "新队员" } },
      ],
    };
    const raw = tournamentEntrants({ ...base, staff: [] });
    const next = finalEntrants(base, raw);
    expect(next.get("t1")?.members).toEqual(["新队员"]);
    expect(next.get("p2")?.name).toBe("新队员");
    // 原始 entrants 保持不变，供历史数据查询。
    expect(raw.get("p2")?.name).toBe("原个人");
    const own = finalOwnIds(
      base,
      { member: { id: "s1" } as CEETournamentView["members"][number] },
      new Set()
    );
    expect(own.has("p1")).toBe(true);
    expect(own.has("t1")).toBe(true);
    expect(own.has("p2")).toBe(true);
  });
});
