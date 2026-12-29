import { describe, expect, it } from "vitest";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import {
  arrangeProblem,
  castable,
  exhibitionDraft,
  lineupSides,
  matchActions,
  nodeDraft,
  refundNotice,
  toggleLineup,
  type ExhibitionContest,
} from "./Arrange";

const NOW = Date.UTC(2027, 0, 1);
const window = { startAt: NOW + 1000, endAt: NOW + 2000 };
const { view } = tournamentScene("playoffs", "manager", NOW);
const [stage, node] = view.stages
  .flatMap((entry) => entry.nodes.map((item) => [entry, item] as const))
  .find(([entry, item]) => entry.unit === "team" && item.status === "ready")!;
const sides = lineupSides(node, view);

describe("安排赛程里的一场", () => {
  it("默认全员上场，标题照轮次写", () => {
    const draft = nodeDraft(node, stage, window);
    expect(draft).toMatchObject({ ...window, bestOf: null, rules: {} });
    expect(draft.contest).toEqual({ mode: "node", nodeId: node.id, memberIds: null });
    expect(draft.title).not.toBe("");
    expect(arrangeProblem(draft, sides, NOW)).toBeNull();
  });
  it("点掉一个人只少他一个，点回来又是全员", () => {
    const [first, second] = sides[0]!.members;
    const without = toggleLineup(null, first!.id, sides);
    expect(without).not.toContain(first!.id);
    expect(without).toContain(second!.id);
    expect(toggleLineup(without, first!.id, sides)).toBeNull();
  });
  it("一整队都不上场时说清是哪一队", () => {
    let chosen: string[] | null = null;
    for (const { id } of sides[0]!.members) chosen = toggleLineup(chosen, id, sides);
    const draft = nodeDraft(node, stage, window);
    const contest = { mode: "node" as const, nodeId: node.id, memberIds: chosen };
    expect(arrangeProblem({ ...draft, contest }, sides, NOW)).toContain(sides[0]!.name);
  });
  it("时间颠倒、已经过去都不能提交", () => {
    const draft = nodeDraft(node, stage, window);
    expect(arrangeProblem({ ...draft, endAt: draft.startAt }, sides, NOW)).not.toBeNull();
    expect(arrangeProblem(draft, sides, draft.endAt)).not.toBeNull();
  });
});

describe("表演赛", () => {
  const people = castable(view);
  const fill = (names: [string, string], ids: [string[], string[]]) => ({
    ...exhibitionDraft(window),
    title: "谢幕赛",
    contest: {
      mode: "exhibition",
      stageId: null,
      sides: names.map((name, index) => ({ name, memberIds: ids[index]! })),
    } satisfies ExhibitionContest,
  });
  it("选手和工作人员都能上场，同一个人只列一次", () => {
    const ids = people.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const { id } of [...view.players, ...view.staff]) expect(ids).toContain(id);
  });
  it("标题、各方的名字与人都齐了才行", () => {
    const [a, b] = people;
    expect(arrangeProblem(exhibitionDraft(window), [], NOW)).toContain("标题");
    expect(arrangeProblem(fill(["红", " "], [[a!.id], [b!.id]]), [], NOW)).toContain("名字");
    expect(arrangeProblem(fill(["红", "白"], [[a!.id], []]), [], NOW)).toContain("白");
    expect(arrangeProblem(fill(["红", "白"], [[a!.id], [b!.id]]), [], NOW)).toBeNull();
  });
  it("换了人才说押过的全部退回；改队名、同一边换个次序都不算", () => {
    const [a, b, c] = people.map(({ id }) => id);
    const before = fill(["红", "白"], [[a!, b!], [c!]]);
    expect(refundNotice(before, fill(["蓝", "白"], [[b!, a!], [c!]]), 1)).toBeNull();
    expect(refundNotice(before, fill(["红", "白"], [[a!], [c!, b!]]), 1)).toContain("全部退回");
  });
});

it("局数真的变了，才说猜比分的会退回", () => {
  const draft = nodeDraft(node, stage, window);
  expect(refundNotice(draft, { ...draft, bestOf: 3 }, 3)).toBeNull();
  expect(refundNotice(draft, { ...draft, bestOf: 5 }, 3)).toContain("比分");
  expect(refundNotice(draft, { ...draft, startAt: NOW + 1500, title: "换个名字" }, 3)).toBeNull();
});

it("每个时刻能做的事", () => {
  const result = {} as NonNullable<Parameters<typeof matchActions>[0]["result"]>;
  expect(matchActions({ begun: false, result: null, status: "waiting" })).toEqual([
    "arrange",
    "substitute",
    "crew",
    "extend",
    "award",
    "remove",
  ]);
  expect(matchActions({ begun: false, result: null, status: "expired" })).toEqual([
    "arrange",
    "crew",
    "extend",
    "award",
    "remove",
  ]);
  expect(matchActions({ begun: true, result: null })).toEqual(["crew", "extend", "award"]);
  expect(matchActions({ begun: true, result })).toEqual(["award"]);
  expect(matchActions({ begun: false, result })).toEqual(["award", "remove"]);
  // 站点管理员连开过题的也能删。
  expect(matchActions({ begun: true, result: null }, true)).toEqual([
    "crew",
    "extend",
    "award",
    "remove",
  ]);
  expect(matchActions({ begun: true, result }, true)).toEqual(["award", "remove"]);
});
