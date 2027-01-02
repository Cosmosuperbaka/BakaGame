import type {
  CEETournamentBestOf,
  CEETournamentMatchEntry,
  CEETournamentMatchRules,
  CEETournamentRuleOverrides,
  CEETournamentView,
} from "@bakagame/shared";
import { UNLIMITED_POPULARITY } from "./AnswerPopularity";
import { applyRules, matchRules, patchFullRules, RULE_SECTIONS, type RuleSection } from "./Rules";

// ==================== 规则复制纯逻辑 ====================
// 赛事通用规则、阶段规则与单场规则共用一套分段结构；这里统一收集可复制来源并深拷贝单段或全部数值。

export type RuleCopyScope = "all" | RuleSection;

export type RuleCopySource = {
  key: string;
  label: string;
  group: string;
  rules: CEETournamentMatchRules;
  /** 题目设置整段继承，数值相同也可能是单独规定的。 */
  settingsFrom: "赛事通用" | "阶段单独规定" | "本场单独规定" | "开赛时规则";
  bestOf?: CEETournamentBestOf;
} & ({ kind: "stage"; stageId: string } | { kind: "tournament" | "match" });

export interface RuleCopyExclude {
  excludeStageId?: string;
  excludeMatchId?: string;
}

function settingsSource(
  stage?: CEETournamentRuleOverrides,
  match?: CEETournamentMatchEntry
): RuleCopySource["settingsFrom"] {
  if (match?.begun) return "开赛时规则";
  if (match?.overrides.settings) return "本场单独规定";
  return stage?.settings ? "阶段单独规定" : "赛事通用";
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
      settingsFrom: "赛事通用",
    },
  ];
  for (const stage of view.stages) {
    if (stage.format.kind === "split" || stage.id === excludeStageId) continue;
    sources.push({
      key: `stage:${stage.id}`,
      kind: "stage",
      stageId: stage.id,
      label: stage.name,
      group: "阶段",
      rules: applyRules(view.rules, stage.rules),
      settingsFrom: settingsSource(stage.rules),
    });
  }
  for (const match of view.matches) {
    if (match.id === excludeMatchId) continue;
    const stage = view.stages.find(
      ({ id, nodes }) =>
        id === match.exhibition?.stageId || nodes.some((node) => node.id === match.nodeId)
    );
    const { bestOf } = match.overrides;
    const prefix = stage ? `${stage.name} · ` : match.exhibition ? "表演赛 · " : "";
    sources.push({
      key: `match:${match.id}`,
      kind: "match",
      label: `${prefix}${match.title}`,
      group: "对局",
      rules: matchRules(view.rules, stage?.rules, match),
      settingsFrom: settingsSource(stage?.rules, match),
      ...(bestOf ? { bestOf } : {}),
    });
  }
  return sources;
}

/**
 * 复制一段规则并确保禁用中的同步模式保持关闭。
 * 来源没有人气区间时写成明确不限，否则复制到阶段或单场后又会沿用上一级的区间。
 */
function cloneSection(
  rules: CEETournamentMatchRules,
  section: RuleSection
): CEETournamentRuleOverrides {
  if (section === "settings")
    return { settings: { ...structuredClone(rules.settings), syncMode: false } };
  return {
    [section]: structuredClone(rules[section] ?? UNLIMITED_POPULARITY),
  } as CEETournamentRuleOverrides;
}

/** 把来源规则的单段或全部各段复制到阶段/单场的覆盖对象中。 */
export function copyRuleOverrides(
  source: Pick<RuleCopySource, "rules">,
  scope: RuleCopyScope,
  currentOverrides: CEETournamentRuleOverrides
): CEETournamentRuleOverrides {
  const sections: readonly RuleSection[] = scope === "all" ? RULE_SECTIONS : [scope];
  return sections.reduce<CEETournamentRuleOverrides>(
    (next, section) => ({ ...next, ...cloneSection(source.rules, section) }),
    currentOverrides
  );
}

/** 把来源规则的单段或全部各段复制到一份写满的规则中：赛事通用规则与自定义训练房。 */
export const copyFullRules = (
  source: Pick<RuleCopySource, "rules">,
  scope: RuleCopyScope,
  currentRules: CEETournamentMatchRules
): CEETournamentMatchRules => patchFullRules(currentRules, copyRuleOverrides(source, scope, {}));
