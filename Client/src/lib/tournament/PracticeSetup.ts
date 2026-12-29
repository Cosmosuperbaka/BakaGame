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

export type PracticeTemplateSource =
  CEETournamentPayload<"cee.tournament.practiceTemplate">["source"];

export type PracticeCopyScope =
  | "all"
  | "sides"
  | "bestOf"
  | "cuts"
  | "pauseWithoutDirector"
  | RuleSection
  | "scoring.exactPoints"
  | "scoring.franchisePoints"
  | "scoring.win"
  | "scoring.overtime"
  | "scoring.bans"
  | "settings.answerMode"
  | "settings.scope"
  | "settings.maxAttempts"
  | "settings.timeLimit"
  | "settings.nonstopMode"
  | "settings.tagCounts"
  | "flow.autoStart"
  | "flow.pauseOnDisconnect"
  | "flow.spectate"
  | "flow.reveal";

export interface PracticeTemplateOption {
  key: string;
  kind: "tournament" | "stage" | "match" | "node";
  group: "赛事" | "阶段" | "对局" | "场次";
  label: string;
  source: PracticeTemplateSource | null;
}

export interface PracticeCopyScopeGroup {
  label: string;
  options: readonly { value: PracticeCopyScope; label: string }[];
}

export const PRACTICE_DEFAULT_TITLE = "自定义训练房";

export const PRACTICE_COPY_SCOPE_GROUPS: readonly PracticeCopyScopeGroup[] = [
  {
    label: "整套与对阵",
    options: [
      { value: "all", label: "整套设置" },
      { value: "sides", label: "参赛方与席位" },
      { value: "bestOf", label: "局数" },
      { value: "cuts", label: "名次线" },
      { value: "pauseWithoutDirector", label: "无导播暂停" },
    ],
  },
  {
    label: RULE_SECTION_TEXT.scoring,
    options: [
      { value: "scoring", label: "得分与胜负（整段）" },
      { value: "scoring.exactPoints", label: "猜中分值" },
      { value: "scoring.franchisePoints", label: "同系列分值" },
      { value: "scoring.win", label: "获胜条件" },
      { value: "scoring.overtime", label: "加时规则" },
      { value: "scoring.bans", label: "作品 BP" },
    ],
  },
  {
    label: RULE_SECTION_TEXT.settings,
    options: [
      { value: "settings", label: "题目与作答（整段）" },
      { value: "settings.answerMode", label: "出题方式" },
      { value: "settings.scope", label: "题目范围" },
      { value: "settings.maxAttempts", label: "最大猜测次数" },
      { value: "settings.timeLimit", label: "单题限时" },
      { value: "settings.nonstopMode", label: "血战模式" },
      { value: "settings.tagCounts", label: "线索标签数" },
    ],
  },
  {
    label: `${RULE_SECTION_TEXT.clues}与${RULE_SECTION_TEXT.flow}`,
    options: [
      { value: "clues", label: "公开线索" },
      { value: "flow", label: "流程与观赛（整段）" },
      { value: "flow.autoStart", label: "人齐自动开题" },
      { value: "flow.pauseOnDisconnect", label: "掉线暂停" },
      { value: "flow.spectate", label: "观众可见作答时机" },
      { value: "flow.reveal", label: "答案公布时机" },
    ],
  },
];

export const PRACTICE_COPY_SCOPES: readonly { value: PracticeCopyScope; label: string }[] =
  PRACTICE_COPY_SCOPE_GROUPS.flatMap((group) => group.options);

const SCOPE_LABELS = new Map<PracticeCopyScope, string>(
  PRACTICE_COPY_SCOPES.map((item) => [item.value, item.label])
);

export const practiceCopyScopeLabel = (scope: PracticeCopyScope): string =>
  SCOPE_LABELS.get(scope) ?? "整套设置";

export const PRACTICE_BEST_OF_OPTIONS: readonly {
  value: `${CEETournamentBestOf}`;
  label: string;
}[] = [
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

function pickScopeFields(settings: CEETournamentMatchRules["settings"]) {
  return {
    startYear: settings.startYear,
    endYear: settings.endYear,
    topNSubjects: settings.topNSubjects,
    useSubjectPerYear: settings.useSubjectPerYear,
    metaTags: structuredClone(settings.metaTags),
    useIndex: settings.useIndex,
    indexId: settings.indexId,
    addedSubjects: structuredClone(settings.addedSubjects),
    mainCharacterOnly: settings.mainCharacterOnly,
    characterNum: settings.characterNum,
    subjectSearch: settings.subjectSearch,
  };
}

function pickTagCountFields(settings: CEETournamentMatchRules["settings"]) {
  return {
    subjectTagNum: settings.subjectTagNum,
    characterTagNum: settings.characterTagNum,
  };
}

function isRuleSection(scope: PracticeCopyScope): scope is RuleSection {
  return (RULE_SECTIONS as readonly string[]).includes(scope);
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

type ScopeApplier = (
  current: CEETournamentPracticeSetup,
  template: CEETournamentPracticeSetup
) => CEETournamentPracticeSetup;

const patchScoring = (
  current: CEETournamentPracticeSetup,
  patch: Partial<CEETournamentMatchRules["scoring"]>
): CEETournamentPracticeSetup => ({
  ...current,
  rules: {
    ...current.rules,
    scoring: { ...current.rules.scoring, ...patch },
  },
});

const patchSettings = (
  current: CEETournamentPracticeSetup,
  patch: Partial<CEETournamentMatchRules["settings"]>
): CEETournamentPracticeSetup => ({
  ...current,
  rules: {
    ...current.rules,
    settings: { ...current.rules.settings, ...patch, syncMode: false },
  },
});

const patchFlow = (
  current: CEETournamentPracticeSetup,
  patch: Partial<CEETournamentMatchRules["flow"]>
): CEETournamentPracticeSetup => ({
  ...current,
  rules: {
    ...current.rules,
    flow: { ...current.rules.flow, ...patch },
  },
});

const FIELD_APPLIERS: Partial<Record<PracticeCopyScope, ScopeApplier>> = {
  all: (current, template) => {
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
  },
  sides: (current, template) => {
    const sides = structuredClone(template.sides);
    return {
      ...current,
      sides,
      bestOf: sides.length > 2 ? 1 : current.bestOf,
      cuts: normalizeCuts(template.cuts, sides.length),
    };
  },
  bestOf: (current, template) => ({
    ...current,
    bestOf: current.sides.length > 2 ? 1 : template.bestOf,
  }),
  cuts: (current, template) => ({
    ...current,
    cuts: normalizeCuts(template.cuts, current.sides.length),
  }),
  pauseWithoutDirector: (current, template) => ({
    ...current,
    pauseWithoutDirector: template.pauseWithoutDirector,
  }),
  "scoring.exactPoints": (current, template) =>
    patchScoring(current, {
      exactPoints: Math.max(
        template.rules.scoring.exactPoints,
        current.rules.scoring.franchisePoints
      ),
    }),
  "scoring.franchisePoints": (current, template) =>
    patchScoring(current, {
      franchisePoints: Math.min(
        template.rules.scoring.franchisePoints,
        current.rules.scoring.exactPoints
      ),
    }),
  "scoring.win": (current, template) =>
    patchScoring(current, { win: structuredClone(template.rules.scoring.win) }),
  "scoring.overtime": (current, template) =>
    patchScoring(current, { overtime: structuredClone(template.rules.scoring.overtime) }),
  "scoring.bans": (current, template) =>
    patchScoring(current, { bans: structuredClone(template.rules.scoring.bans) }),
  "settings.answerMode": (current, template) =>
    patchSettings(current, { answerMode: template.rules.settings.answerMode }),
  "settings.scope": (current, template) =>
    patchSettings(current, pickScopeFields(template.rules.settings)),
  "settings.maxAttempts": (current, template) =>
    patchSettings(current, { maxAttempts: template.rules.settings.maxAttempts }),
  "settings.timeLimit": (current, template) =>
    patchSettings(current, { timeLimit: template.rules.settings.timeLimit }),
  "settings.nonstopMode": (current, template) =>
    patchSettings(current, { nonstopMode: template.rules.settings.nonstopMode }),
  "settings.tagCounts": (current, template) =>
    patchSettings(current, pickTagCountFields(template.rules.settings)),
  "flow.autoStart": (current, template) =>
    patchFlow(current, { autoStart: template.rules.flow.autoStart }),
  "flow.pauseOnDisconnect": (current, template) =>
    patchFlow(current, { pauseOnDisconnect: template.rules.flow.pauseOnDisconnect }),
  "flow.spectate": (current, template) =>
    patchFlow(current, { spectate: template.rules.flow.spectate }),
  "flow.reveal": (current, template) => patchFlow(current, { reveal: template.rules.flow.reveal }),
};

/** 把训练房模板按整套、整段或单个值合入当前草稿；同步模式始终强制关闭。 */
export function applyPracticeTemplate(
  current: CEETournamentPracticeSetup,
  template: CEETournamentPracticeSetup,
  scope: PracticeCopyScope
): CEETournamentPracticeSetup {
  const apply = FIELD_APPLIERS[scope];
  if (apply) return apply(current, template);
  if (isRuleSection(scope)) {
    return {
      ...current,
      rules: {
        ...current.rules,
        [scope]: cloneRuleSection(template.rules, scope),
      } as CEETournamentMatchRules,
    };
  }
  return current;
}

const SCOPE_READERS: Partial<
  Record<PracticeCopyScope, (setup: CEETournamentPracticeSetup) => unknown>
> = {
  all: (setup) => ({
    rules: setup.rules,
    bestOf: setup.bestOf,
    sides: setup.sides,
    cuts: normalizeCuts(setup.cuts, setup.sides.length),
    pauseWithoutDirector: setup.pauseWithoutDirector,
  }),
  sides: (setup) => ({ sides: setup.sides, cuts: normalizeCuts(setup.cuts, setup.sides.length) }),
  bestOf: (setup) => setup.bestOf,
  cuts: (setup) => normalizeCuts(setup.cuts, setup.sides.length),
  pauseWithoutDirector: (setup) => setup.pauseWithoutDirector,
  "scoring.exactPoints": (setup) => setup.rules.scoring.exactPoints,
  "scoring.franchisePoints": (setup) => setup.rules.scoring.franchisePoints,
  "scoring.win": (setup) => setup.rules.scoring.win,
  "scoring.overtime": (setup) => setup.rules.scoring.overtime,
  "scoring.bans": (setup) => setup.rules.scoring.bans,
  "settings.answerMode": (setup) => setup.rules.settings.answerMode,
  "settings.scope": (setup) => pickScopeFields(setup.rules.settings),
  "settings.maxAttempts": (setup) => setup.rules.settings.maxAttempts,
  "settings.timeLimit": (setup) => setup.rules.settings.timeLimit,
  "settings.nonstopMode": (setup) => setup.rules.settings.nonstopMode,
  "settings.tagCounts": (setup) => pickTagCountFields(setup.rules.settings),
  "flow.autoStart": (setup) => setup.rules.flow.autoStart,
  "flow.pauseOnDisconnect": (setup) => setup.rules.flow.pauseOnDisconnect,
  "flow.spectate": (setup) => setup.rules.flow.spectate,
  "flow.reveal": (setup) => setup.rules.flow.reveal,
};

/** 序列化当前目标项的切片快照，供慢请求返回时判断是否已被玩家手动修改。 */
export function capturePracticeScope(
  setup: CEETournamentPracticeSetup,
  scope: PracticeCopyScope
): string {
  const reader = SCOPE_READERS[scope];
  const value = reader ? reader(setup) : isRuleSection(scope) ? setup.rules[scope] : setup;
  return JSON.stringify(value);
}

/** 若慢请求期间目标项快照发生变化，返回 true 以避免旧模板覆盖玩家最新修改。 */
export function hasPracticeScopeChanged(
  beforeSnapshot: string,
  latestSetup: CEETournamentPracticeSetup,
  scope: PracticeCopyScope
): boolean {
  return capturePracticeScope(latestSetup, scope) !== beforeSnapshot;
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
