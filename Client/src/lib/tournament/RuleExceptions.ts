import type {
  CEETournamentMatchRules,
  CEETournamentStageView,
  CEETournamentView,
} from "@bakagame/shared";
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
} & (
  | { kind: "stages"; stages: RuleSheet["stages"] }
  | { kind: "match"; matchId: string; title: string }
);

/** 先列另有规定的阶段，再列单独改过的对局。 */
export function tournamentRuleExceptions(
  view: Pick<CEETournamentView, "matches" | "stages">,
  rules: CEETournamentMatchRules
): RuleException[] {
  return [
    ...stageRuleSheets(rules, view.stages).map(({ stages, variants }) => ({
      kind: "stages" as const,
      stages,
      variants,
      bestOf: null,
    })),
    ...view.matches.flatMap((match) => {
      const { bestOf, variants } = matchRuleVariants(match, rules, view.stages);
      const place = locateMatch(view, { nodeId: null, matchId: match.id });
      if (!place || (!bestOf && !variants.length)) return [];
      const { full: title } = place;
      return [{ kind: "match" as const, matchId: match.id, title, bestOf, variants }];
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
