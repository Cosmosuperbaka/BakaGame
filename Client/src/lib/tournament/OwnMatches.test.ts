import { describe, expect, it } from "vitest";
import type {
  CEETournamentMatchEntry,
  CEETournamentStaffRole,
  CEETournamentView,
} from "@bakagame/shared";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { tournamentEntrants } from "./Entrants";
import { ownMatches, ownOutlook, withdrawBlock } from "./OwnMatches";

const match = (id: string, entrantIds: string[], rest: Partial<CEETournamentMatchEntry> = {}) =>
  ({
    id,
    entrantIds,
    status: "waiting",
    startAt: 0,
    exhibition: null,
    ...rest,
  }) as CEETournamentMatchEntry;
const self = (enter: string[], staff: CEETournamentStaffRole[] = []) =>
  ({ enter, member: { id: "我", staff } }) as Parameters<typeof ownMatches>[1];
const own = new Set(["我", "我队"]);
const names = (list: ReturnType<typeof ownMatches>) =>
  list.map(({ match: { id }, playing }) => `${id}${playing ? "上场" : "执裁"}`);

describe("本人接下来要进场的对局", () => {
  it("只列进得去的；打完的不再列", () => {
    const matches = [
      match("第二场", ["我队", "乙"], { startAt: 20 }),
      match("第一场", ["我", "甲"], { startAt: 10 }),
      match("别人的", ["甲", "乙"]),
      match("打完的", ["我", "丙"], { status: "done" }),
    ];
    expect(names(ownMatches(matches, self(["第二场", "第一场", "打完的"]), own))).toEqual([
      "第一场上场",
      "第二场上场",
    ]);
  });

  it("裁判与导播列要执裁的，自己上场的仍按上场算", () => {
    const matches = [match("执裁", ["甲", "乙"]), match("自己的", ["我", "乙"], { startAt: 1 })];
    expect(names(ownMatches(matches, self(["执裁", "自己的"], ["referee"]), own))).toEqual([
      "执裁执裁",
      "自己的上场",
    ]);
  });

  it("只管理赛事、不执裁的人，不把每一场都算成自己的", () => {
    const matches = [match("甲对乙", ["甲", "乙"])];
    expect(ownMatches(matches, self(["甲对乙"], ["admin"]), own)).toEqual([]);
  });

  it("表演赛看本人在不在某一边", () => {
    const sides = [{ id: "左", name: "左", memberIds: ["我"] }];
    const matches = [match("谢幕赛", ["左", "右"], { exhibition: { stageId: null, sides } })];
    expect(names(ownMatches(matches, self(["谢幕赛"]), new Set()))).toEqual(["谢幕赛上场"]);
  });

  it("替补出场算本人上场，被替下的那一场不再算本人上场", () => {
    const subInMatch = match("替补局", ["甲", "乙"], {
      substitutions: [
        { originalId: "甲", originalLabel: "甲", memberId: "我", label: "我", entrantId: "甲" },
      ],
    });
    const subOutMatch = match("被替局", ["我", "乙"], {
      substitutions: [
        { originalId: "我", originalLabel: "我", memberId: "外援", label: "外援", entrantId: "我" },
      ],
    });
    expect(names(ownMatches([subInMatch, subOutMatch], self(["替补局", "被替局"]), own))).toEqual([
      "替补局上场",
    ]);
  });
});

describe("参赛的人接下来等什么", () => {
  const { view } = tournamentScene("playoffs");
  const entrants = tournamentEntrants(view);
  const outlook = (shown: CEETournamentView, id: string) =>
    ownOutlook(shown, new Set([id]), entrants);
  const nodes = view.stages.flatMap((stage) => stage.nodes);
  const ready = nodes.find(({ status }) => status === "ready")!;
  const [me, rival] = ready.slots.map(({ entrantId }) => entrantId!);

  it("对手定了、只差时间的写出对手", () => {
    expect(outlook(view, me!)).toEqual({
      text: `下一场对${entrants.get(rival!)!.name}，时间待定`,
      playing: true,
    });
  });

  it("排好了时间的另有进场的卡片，不再重复说", () => {
    const next = view.matches.find(({ status, exhibition }) => status === "live" && !exhibition)!;
    expect(outlook(view, next.entrantIds[0]!)).toBeNull();
  });

  it("赛程还没排、上游还没打完的等主办方排", () => {
    const { view: early } = tournamentScene("signup");
    const stages = early.stages.map((stage) => ({ ...stage, nodes: [] }));
    expect(outlook({ ...early, stages }, "谁都行")).toEqual({
      text: "等主办方排好下一场。",
      playing: true,
    });
  });

  it("名次定下来的说打完了，不再说等着排", () => {
    const { view: done } = tournamentScene("finished");
    const stages = done.stages.map((stage) => ({
      ...stage,
      nodes: stage.nodes.filter(({ status }) => status === "done"),
    }));
    expect(outlook({ ...done, stages }, done.boards[0]!.rows[0]!.entrantId)).toMatchObject({
      playing: false,
    });
  });
});

describe("为什么退不了", () => {
  const { view } = tournamentScene("major");
  const stage = view.stages[0]!;
  const [entry] = stage.entries;
  const id = entry!.kind === "seeds" ? entry!.entrantIds[0]! : "";

  it("上过场的、排进赛程的说明原因；都没有的可以退", () => {
    expect(withdrawBlock(view, { id, seated: true })).toMatch(/上过场/);
    expect(withdrawBlock(view, { id, seated: false })).toMatch(/名单已经锁定/);
    const open = { stages: [{ ...stage, locked: false }] };
    expect(withdrawBlock(open, { id, seated: false })).toBeNull();
    expect(withdrawBlock(view, { id: "候补", seated: false })).toBeNull();
  });
});
