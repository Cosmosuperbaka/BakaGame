import { describe, expect, it } from "vitest";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { tournamentEntrants } from "./Entrants";
import { laterText, programRows, programSections, tournamentProgram } from "./Program";

const { view } = tournamentScene("playoffs", "manager");
const program = tournamentProgram(view, tournamentEntrants(view), Date.now());

describe("管理页的对局列表", () => {
  it("每场对局与每个待安排的场次都在，且只出现一次", () => {
    const rows = programRows(program);
    const ready = view.stages.flatMap(({ nodes }) => nodes.filter((n) => n.status === "ready"));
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
    ]);
  });
  it("只看一种时只有那一段；一场都没有就什么也不列", () => {
    expect(programSections(program, "done").map(({ state }) => state)).toEqual(["done"]);
    expect(programSections(program, "expired")).toEqual([]);
  });
  it("还排不了的写清几场、在哪个阶段", () => {
    expect(laterText(program)).toBe("淘汰赛还有 2 场要等前面打完、定下对阵才能安排");
    const { view: league } = tournamentScene("drawn", "manager");
    expect(laterText(tournamentProgram(league, tournamentEntrants(league), Date.now()))).toBe(
      "决赛圈还有 6 场要等前面打完、定下对阵才能安排"
    );
    expect(laterText([])).toBeNull();
  });
});
