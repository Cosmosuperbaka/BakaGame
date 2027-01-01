import { describe, expect, it } from "vitest";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { tournamentEntrants } from "./Entrants";
import { programRows, programSections, tournamentProgram } from "./Program";

const { view } = tournamentScene("playoffs", "manager");
const program = tournamentProgram(view, tournamentEntrants(view), Date.now());

describe("管理页的对局列表", () => {
  it("每场对局与每个待安排的场次都在，且只出现一次", () => {
    const rows = programRows(program);
    const ready = view.stages.flatMap(({ nodes }) =>
      nodes.filter((n) => ["pending", "undrawn", "ready"].includes(n.status))
    );
    expect(rows).toHaveLength(view.matches.length + ready.length);
    expect(new Set(rows.map(({ key }) => key)).size).toBe(rows.length);
  });
  it("表演赛单列一组，排在最后", () => {
    expect(program.at(-1)).toMatchObject({ id: null, name: "表演赛" });
    expect(program.slice(0, -1).every(({ id }) => id !== null)).toBe(true);
  });
  it("按要不要处理分段，过期的打头；写明是哪个阶段的哪一轮，没有空组", () => {
    const { id } = view.matches.find(({ status }) => status === "waiting")!;
    const late = tournamentProgram(
      {
        ...view,
        matches: view.matches.map((match) =>
          match.id === id ? { ...match, status: "expired" as const } : match
        ),
      },
      tournamentEntrants(view),
      Date.now()
    );
    const open = programSections(late, "open");
    expect(open.map(({ state }) => state)).toEqual(["expired", "live", "ready"]);
    for (const { state, count, groups } of open) {
      expect(groups.every(({ rows }) => rows.length > 0)).toBe(true);
      const rows = groups.flatMap((group) => group.rows);
      expect(rows).toHaveLength(count);
      expect(rows.every((row) => row.state === state)).toBe(true);
    }
    expect(open.find(({ state }) => state === "ready")!.groups.map(({ title }) => title)).toEqual([
      "淘汰赛 · 败者组第 3 轮",
      "淘汰赛 · 败者组决赛",
      "淘汰赛 · 总决赛",
    ]);
  });
  it("只看一种时只有那一段；一场都没有就什么也不列", () => {
    expect(programSections(program, "done").map(({ state }) => state)).toEqual(["done"]);
    expect(programSections(program, "expired")).toEqual([]);
  });
  it("赛制未锁定时不能安排，锁定后可以预排待抽签或待晋级场次，不排轮空", () => {
    const { view: league } = tournamentScene("drawn", "manager");
    const list = (locked: boolean) =>
      programRows(tournamentProgram({ ...league, locked }, tournamentEntrants(league), Date.now()));
    expect(list(false)).toHaveLength(0);
    expect(list(true)).toHaveLength(24);
    expect(list(true).filter(({ matchup }) => matchup.status === "pending")).toHaveLength(6);
    const { view: manual } = tournamentScene("unplaced", "manager");
    const rows = programRows(tournamentProgram(manual, tournamentEntrants(manual), Date.now()));
    expect(rows.filter(({ matchup }) => matchup.status === "undrawn")).toHaveLength(3);
  });
  it("预排过期仍只列在已预排，不会重复创建或要求裁定", () => {
    const { view: waiting } = tournamentScene("playoffs", "manager");
    const node = waiting.stages
      .flatMap(({ nodes }) => nodes)
      .find(({ status }) => status === "pending")!;
    node.plan = {
      id: "plan",
      title: "预排的决赛",
      startAt: 100,
      endAt: 200,
      draft: null,
      crew: null,
    };
    const rows = programRows(tournamentProgram(waiting, tournamentEntrants(waiting), 300));
    expect(rows.filter(({ key }) => key === node.id)).toMatchObject([
      { state: "planned", title: node.plan.title, matchup: { status: "pending" } },
    ]);
  });
});
