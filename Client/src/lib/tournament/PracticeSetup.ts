import type {
  CEETournamentBestOf,
  CEETournamentMatchRules,
  CEETournamentPayload,
  CEETournamentPracticeSetup,
  CEETournamentView,
} from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS as LIMITS } from "@bakagame/shared/values";
import { nodeTitle } from "./Labels";
import { RULE_SECTION_TEXT, RULE_SECTIONS, type RuleSection } from "./Rules";

// ==================== 自定义训练房设置与模板复制 ====================
// 与服务端 `CEETournamentPractice.ts` `customTemplate` 保持同一套校验与规范化规则。

export type PracticeTemplateSource = CEETournamentPayload<"cee.tournament.practiceTemplate">["source"];
export type PracticeCopyScope =
  | "all"
  | "sides"
  | "bestOf"
  | "pauseWithoutDirector"
  | RuleSection;

export interface PracticeTemplateOption {
  key: string;
  kind: "tournament" | "stage" | "match" | "node";
  group: "赛事" | "阶段" | "对局" | "场次";
  label: string;
  source: PracticeTemplateSource | null;
}

export const PRACTICE_DEFAULT_TITLE = "自定义训练房";

export const PRACTICE_COPY_SCOPES: readonly { value: PracticeCopyScope; label: string }[] = [
  { value: "all", label: "整套设置" },
  { value: "sides", label: "参赛方与席位" },
  { value: "bestOf", label: "局数与名次线" },
  { value: "pauseWithoutDirector", label: "无导播暂停" },
  ...RULE_SECTIONS.map((section) => ({ value: section, label: RULE_SECTION_TEXT[section] })),
];

export const PRACTICE_BEST_OF_OPTIONS: readonly { value: `${CEETournamentBestOf}`; label: string }[] = [
  { value: "1", label: "BO1" },
  { value: "3", label: "BO3" },
  { value: "5", label: "BO5" },
  { value: "7", label: "BO7" },
];

function cloneRules(rules: CEETournamentMatchRules): CEETournamentMatchRules {
  const cloned = structuredClone(rules);
  cloned.settings.syncMode = false;
  return cloned;
}

function cloneRuleSection<S extends RuleSection>(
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

function normalizeCuts(cuts: readonly number[] | undefined, sideCount: number): number[] {
  if (sideCount <= 2) return [1];
  const valid = [...new Set((cuts ?? [1]).filter((rank) => rank >= 1 && rank < sideCount))].sort(
    (a, b) => a - b
  );
  return valid.length > 0 ? valid : [1];
}

/** 根据当前赛事生成一份可直接开房的默认自定义训练房配置。 */
export function defaultPracticeSetup(
  view: Pick<CEETournamentView, "rules" | "teams" | "stages">
): CEETournamentPracticeSetup {
  const teamMode = view.teams.length > 0 || view.stages.some((stage) => stage.unit === "team");
  const size = teamMode ? Math.max(1, Math.min(2, Math.floor(LIMITS.seatsPerMatch / 2))) : 1;
  return {
    title: PRACTICE_DEFAULT_TITLE,
    rules: cloneRules(view.rules),
    bestOf: 3,
    sides: [
      { name: "甲队", size, headStart: 0 },
      { name: "乙队", size, headStart: 0 },
    ],
    cuts: [1],
    pauseWithoutDirector: false,
  };
}

/** 收集可供自主设置逐项读取并复制的来源：赛事通用、阶段、已安排对局、未安排场次。 */
export function practiceTemplateSources(
  view: Pick<CEETournamentView, "stages" | "matches">
): PracticeTemplateOption[] {
  const options: PracticeTemplateOption[] = [
    {
      key: "tournament",
      kind: "tournament",
      group: "赛事",
      label: "赛事通用规则",
      source: null,
    },
  ];
  const usedNodeIds = new Set<string>();

  for (const stage of view.stages) {
    if (stage.format.kind === "split") continue;
    options.push({
      key: `stage:${stage.id}`,
      kind: "stage",
      group: "阶段",
      label: stage.name,
      source: { stageId: stage.id },
    });
  }

  for (const match of view.matches) {
    if (match.nodeId) usedNodeIds.add(match.nodeId);
    options.push({
      key: `match:${match.id}`,
      kind: "match",
      group: "对局",
      label: match.title,
      source: { matchId: match.id },
    });
  }

  for (const stage of view.stages) {
    if (stage.format.kind === "split") continue;
    for (const node of stage.nodes) {
      if (node.status === "bye" || node.status === "skipped" || usedNodeIds.has(node.id)) continue;
      const title = nodeTitle(node, stage);
      options.push({
        key: `node:${node.id}`,
        kind: "node",
        group: "场次",
        label: `${stage.name} · ${title}`,
        source: { nodeId: node.id, title },
      });
    }
  }

  return options;
}

/** 把训练房模板按范围合入当前草稿；同步模式始终强制关闭。 */
export function applyPracticeTemplate(
  current: CEETournamentPracticeSetup,
  template: CEETournamentPracticeSetup,
  scope: PracticeCopyScope
): CEETournamentPracticeSetup {
  if (scope === "all") {
    const sides = structuredClone(template.sides);
    const keepTitle = current.title.trim() && current.title.trim() !== PRACTICE_DEFAULT_TITLE;
    return {
      title: keepTitle ? current.title : template.title,
      rules: cloneRules(template.rules),
      bestOf: sides.length > 2 ? 1 : template.bestOf,
      sides,
      cuts: normalizeCuts(template.cuts, sides.length),
      pauseWithoutDirector: template.pauseWithoutDirector,
    };
  }
  if (scope === "bestOf") {
    return {
      ...current,
      bestOf: current.sides.length > 2 ? 1 : template.bestOf,
      cuts: normalizeCuts(template.cuts, current.sides.length),
    };
  }
  if (scope === "pauseWithoutDirector") {
    return {
      ...current,
      pauseWithoutDirector: template.pauseWithoutDirector,
    };
  }
  if (scope === "sides") {
    const sides = structuredClone(template.sides);
    return {
      ...current,
      sides,
      bestOf: sides.length > 2 ? 1 : current.bestOf,
      cuts: normalizeCuts(template.cuts, sides.length),
    };
  }
  return {
    ...current,
    rules: {
      ...current.rules,
      [scope]: cloneRuleSection(template.rules, scope),
    } as CEETournamentMatchRules,
  };
}

/** 与服务端 `customTemplate` 对齐的前置校验；通过时返回 null。 */
export function validatePracticeSetup(setup: CEETournamentPracticeSetup): string | null {
  const title = setup.title.trim();
  if (!title) return "请填写训练房标题";
  if (title.length > LIMITS.titleLength) return `标题最多 ${LIMITS.titleLength} 个字`;
  if (setup.sides.length < 2) return "至少需要两个参赛方";
  if (setup.sides.length > LIMITS.entrants) return `参赛方最多 ${LIMITS.entrants} 个`;

  const seen = new Set<string>();
  let totalSeats = 0;
  for (const side of setup.sides) {
    const name = side.name.trim();
    if (!name) return "请填写每个参赛方的名称";
    if (name.length > LIMITS.labelLength) return `参赛方名称最多 ${LIMITS.labelLength} 个字`;
    if (seen.has(name)) return `参赛方名称不能重复：${name}`;
    seen.add(name);
    totalSeats += side.size;
  }
  if (totalSeats > LIMITS.seatsPerMatch) return `总席位数不能超过 ${LIMITS.seatsPerMatch}`;
  if (setup.sides.length > 2 && setup.bestOf !== 1) return "多方混战只能打一局";
  return null;
}

/** 提交前清理首尾空白、名次线、混战局数与禁用中的同步开关。 */
export function sanitizePracticeSetup(
  setup: CEETournamentPracticeSetup
): CEETournamentPracticeSetup {
  const sides = setup.sides.map((side) => ({
    name: side.name.trim(),
    size: side.size,
    headStart: side.headStart,
  }));
  return {
    title: setup.title.trim(),
    rules: cloneRules(setup.rules),
    bestOf: sides.length > 2 ? 1 : setup.bestOf,
    sides,
    cuts: normalizeCuts(setup.cuts, sides.length),
    pauseWithoutDirector: setup.pauseWithoutDirector,
  };
}
