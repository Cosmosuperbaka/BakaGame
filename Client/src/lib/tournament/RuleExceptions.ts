import type {
  CEETournamentMatchRules,
  CEETournamentStageView,
  CEETournamentView,
} from "@bakagame/shared";
import { headStartTexts } from "./Labels";
import { locateMatch } from "./Locate";
import {
  applyRules,
  matchRuleVariants,
  stageRuleSheets,
  type RuleSheet,
  type RuleVariant,
} from "./Rules";

// ==================== 与通用规则不同的地方 ====================

export type RuleException = {
  bestOf: string | null;
  variants: RuleVariant[];
  /** 不属于规则、但同样只在这里才有的规定：哪些参赛方开局先有几分。 */
  notes: string[];
} & (
  | { kind: "stages"; stages: RuleSheet["stages"] }
  | { kind: "match"; matchId: string; title: string }
);

/** 先列另有规定的阶段，再列单独改过的对局。 */
export function tournamentRuleExceptions(
  view: Pick<CEETournamentView, "matches" | "stages">,
  rules: CEETournamentMatchRules
): RuleException[] {
  const sheets = stageRuleSheets(rules, view.stages);
  const headed = new Map(
    view.stages.flatMap((stage) => {
      const notes = headStartTexts(stage.entries, view.stages);
      return notes.length ? [[stage.id, { stage, notes }] as const] : [];
    })
  );
  // 单独成条的阶段把带分写在自己那一条里；和别的阶段并成一条的、规则没变的，带分另起一条。
  const notesOf = (stages: RuleSheet["stages"]) => {
    const only = stages.length === 1 ? headed.get(stages[0]!.id) : undefined;
    if (only) headed.delete(only.stage.id);
    return only?.notes ?? [];
  };
  return [
    ...sheets.map(({ stages, variants }) => ({
      kind: "stages" as const,
      stages,
      variants,
      bestOf: null,
      notes: notesOf(stages),
    })),
    ...[...headed.values()].map(({ stage: { id, name }, notes }) => ({
      kind: "stages" as const,
      stages: [{ id, name }],
      variants: [],
      bestOf: null,
      notes,
    })),
    ...view.matches.flatMap((match) => {
      const { bestOf, variants } = matchRuleVariants(match, rules, view.stages);
      const place = locateMatch(view, { nodeId: null, matchId: match.id });
      if (!place || (!bestOf && !variants.length)) return [];
      const { full: title } = place;
      return [{ kind: "match" as const, matchId: match.id, title, bestOf, variants, notes: [] }];
    }),
  ];
}

/**
 * 给人看的通用规则：每个要打比赛的阶段都改成了同一套，那一套才是大家实际在用的，
 * 不再先写一份谁也用不到的、再说各阶段另有规定。
 */
export function playedRules(
  rules: CEETournamentMatchRules,
  stages: readonly Pick<CEETournamentStageView, "id" | "name" | "format" | "rules">[]
): CEETournamentMatchRules {
  const played = stages.filter(({ format }) => format.kind !== "split");
  const [sheet] = stageRuleSheets(rules, played);
  return sheet && sheet.stages.length === played.length
    ? applyRules(rules, played[0]!.rules)
    : rules;
}
