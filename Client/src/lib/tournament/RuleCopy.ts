import type {
  CEETournamentBestOf,
  CEETournamentMatchRules,
  CEETournamentRuleOverrides,
  CEETournamentView,
} from "@bakagame/shared";
import { applyRules, RULE_SECTIONS, type RuleSection } from "./Rules";

// ==================== 规则复制纯逻辑 ====================
// 赛事通用规则、阶段规则与单场规则共用一套四段结构；这里统一收集可复制来源并深拷贝单段或全部数值。

export type RuleCopyScope = "all" | RuleSection;

export interface RuleCopySource {
  key: string;
  kind: "tournament" | "stage" | "match";
  label: string;
  group: string;
  rules: CEETournamentMatchRules;
  bestOf?: CEETournamentBestOf;
}

export interface RuleCopyExclude {
  excludeStageId?: string;
  excludeMatchId?: string;
}

/** 收集当前赛事内所有可复制的规则来源：赛事通用、非分组阶段、已安排的对局与表演赛。 */
export function ruleCopySources(
  view: Pick<CEETournamentView, "rules" | "stages" | "matches">,
  { excludeStageId, excludeMatchId }: RuleCopyExclude = {}
): RuleCopySource[] {
  const sources: RuleCopySource[] = [
    {
      key: "tournament",
      kind: "tournament",
      label: "赛事通用规则",
      group: "赛事",
      rules: view.rules,
    },
  ];
  for (const stage of view.stages) {
    if (stage.format.kind === "split" || stage.id === excludeStageId) continue;
    sources.push({
      key: `stage:${stage.id}`,
      kind: "stage",
      label: stage.name,
      group: "阶段",
      rules: applyRules(view.rules, stage.rules),
    });
  }
  for (const match of view.matches) {
    if (match.id === excludeMatchId) continue;
    const stage = view.stages.find(
      ({ id, nodes }) =>
        id === match.exhibition?.stageId || nodes.some((node) => node.id === match.nodeId)
    );
    const { bestOf, ...overrides } = match.overrides;
    const prefix = stage ? `${stage.name} · ` : match.exhibition ? "表演赛 · " : "";
    sources.push({
      key: `match:${match.id}`,
      kind: "match",
      label: `${prefix}${match.title}`,
      group: "对局",
      rules: applyRules(view.rules, stage?.rules ?? {}, overrides),
      ...(bestOf ? { bestOf } : {}),
    });
  }
  return sources;
}

/** 复制一段规则并确保禁用中的同步模式保持关闭。 */
function cloneSection<S extends RuleSection>(
  rules: CEETournamentMatchRules,
  section: S
): CEETournamentMatchRules[S] {
  const cloned = structuredClone(rules[section]);
  if (section === "settings") {
    return {
      ...(cloned as CEETournamentMatchRules["settings"]),
      syncMode: false,
    } as CEETournamentMatchRules[S];
  }
  return cloned;
}

/** 把来源规则的单段或全部四段复制到阶段/单场的覆盖对象中。 */
export function copyRuleOverrides(
  source: Pick<RuleCopySource, "rules">,
  scope: RuleCopyScope,
  currentOverrides: CEETournamentRuleOverrides
): CEETournamentRuleOverrides {
  const sections: readonly RuleSection[] = scope === "all" ? RULE_SECTIONS : [scope];
  const next: CEETournamentRuleOverrides = { ...currentOverrides };
  for (const section of sections) {
    (next as Record<RuleSection, CEETournamentMatchRules[RuleSection]>)[section] = cloneSection(
      source.rules,
      section
    );
  }
  return next;
}

/** 把来源规则的单段或全部四段复制到赛事通用规则对象中。 */
export function copyFullRules(
  source: Pick<RuleCopySource, "rules">,
  scope: RuleCopyScope,
  currentRules: CEETournamentMatchRules
): CEETournamentMatchRules {
  const sections: readonly RuleSection[] = scope === "all" ? RULE_SECTIONS : [scope];
  const next: CEETournamentMatchRules = { ...currentRules };
  for (const section of sections) {
    (next as Record<RuleSection, CEETournamentMatchRules[RuleSection]>)[section] = cloneSection(
      source.rules,
      section
    );
  }
  return next;
}
