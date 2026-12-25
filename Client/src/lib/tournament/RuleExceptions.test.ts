import { describe, expect, it } from "vitest";
import type { CEETournamentRuleOverrides, CEETournamentStageView } from "@bakagame/shared";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { playedRules, tournamentRuleExceptions } from "./RuleExceptions";

const { view } = tournamentScene("playoffs");
const { rules } = view;
const faster = { scoring: { ...rules.scoring, exactPoints: rules.scoring.exactPoints + 1 } };

describe("另有规定的地方", () => {
  it("先列阶段，再列单独改过的对局，叫法和别处一样", () => {
    const [match] = view.matches;
    const matches = view.matches.map((entry) => ({
      ...entry,
      overrides: entry === match ? faster : {},
    }));
    const listed = tournamentRuleExceptions({ ...view, matches }, rules);
    expect(listed.map(({ kind }) => kind)).toEqual([
      ...listed.filter(({ kind }) => kind === "stages").map(() => "stages"),
      "match",
    ]);
    const stage = view.stages.find(({ nodes }) => nodes.some(({ id }) => id === match!.nodeId))!;
    expect(listed.at(-1)).toMatchObject({
      matchId: match!.id,
      title: `${stage.name} · ${match!.title}`,
      variants: [{ section: "scoring" }],
    });
  });

  it("都照通用规则打的，一处也不列", () => {
    const stages = view.stages.map((stage) => ({ ...stage, rules: {} }));
    const matches = view.matches.map((match) => ({ ...match, overrides: {} }));
    expect(tournamentRuleExceptions({ stages, matches }, rules)).toEqual([]);
  });
});

describe("给人看的通用规则", () => {
  const [stage] = view.stages.filter(({ format }) => format.kind !== "split");
  const of = (overrides: CEETournamentRuleOverrides): CEETournamentStageView => ({
    ...stage!,
    rules: overrides,
  });
  const split = { ...tournamentScene("drawn").view.stages[0]!, rules: {} };

  it("每个比赛的阶段都改成同一套，就写那一套；只分组的阶段不算", () => {
    expect(split.format.kind).toBe("split");
    const played = playedRules(rules, [split, of(faster), { ...of(faster), id: "z" }]);
    expect(played.scoring).toEqual(faster.scoring);
  });

  it("有一个阶段不一样，还是写赛事通用的", () => {
    expect(playedRules(rules, [of(faster), { ...of({}), id: "z" }])).toBe(rules);
    expect(playedRules(rules, [])).toBe(rules);
  });
});
