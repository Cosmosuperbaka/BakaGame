import type {
  CEETournamentClue,
  CEETournamentMatchEntry,
  CEETournamentMatchRules,
  CEETournamentRuleOverrides,
  CEETournamentScoring,
  CEETournamentStage,
  CEETournamentStageView,
  CEETournamentWin,
} from "@bakagame/shared";
import { CEE_TOURNAMENT_CLUES } from "@bakagame/shared/values";
import { scopeSummary } from "@/components/cee/CEESettingsRules";
import {
  isUnlimitedPopularity,
  popularityProblem,
  popularityText,
  UNLIMITED_POPULARITY,
} from "./AnswerPopularity";

// ==================== 对局规则的说法 ====================
// 规则分段，按段从赛事、阶段、单场逐级覆盖；说明里各级不一样的要分别列出。

export type RuleSection = keyof CEETournamentMatchRules;
export const RULE_SECTIONS = ["scoring", "settings", "answerPopularity", "clues", "flow"] as const;
export const RULE_SECTION_TEXT: Record<RuleSection, string> = {
  scoring: "得分与胜负",
  settings: "题目",
  answerPopularity: "题目人气",
  clues: "线索",
  flow: "赛场",
};
export const TOURNAMENT_CLUE_TEXT: Record<CEETournamentClue, string> = {
  gender: "性别",
  popularity: "人气",
  appearancesCount: "作品数",
  rating: "最高分",
  year: "登场年份",
  subjectTags: "作品标签",
  characterTags: "角色标签",
  voiceActors: "声优",
  extraTags: "游戏专属标签",
  sharedAppearances: "共同作品",
  franchise: "同系列",
};

/** 怎么算赢：最要紧的那个数单独拿出来，前后各半句。 */
export function winParts(win: CEETournamentWin): [before: string, value: number, after: string] {
  switch (win.mode) {
    case "matchPoint":
      return ["先到", win.target, win.clinch ? "分拿到赛点，再猜中一题获胜" : "分获胜"];
    case "clock":
      return ["答题时间满", win.minutes, "分钟，分高者胜"];
    case "questions":
      return ["打满", win.count, "题，分高者胜"];
  }
}
/** 怎么算赢，一整句。 */
export const winText = (win: CEETournamentWin): string => winParts(win).join(" ");
/** 怎么算赢的短写，挂在比分旁边。 */
export function winLabel(win: CEETournamentWin): string {
  switch (win.mode) {
    case "matchPoint":
      return win.clinch ? `赛点 ${win.target} 分` : `先到 ${win.target} 分`;
    case "clock":
      return `限时 ${win.minutes} 分钟`;
    case "questions":
      return `共 ${win.count} 题`;
  }
}
const minutesText = (seconds: number): string => {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (!minutes) return `${rest} 秒`;
  return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分钟`;
};
/** 一局要打多久，只写由规则算得出的：最少几题、一题最多耗多久。不限时的一题没有上限，就不写。 */
export function paceText({
  scoring: { win, exactPoints, franchisePoints },
  settings: { maxAttempts, timeLimit },
}: Pick<CEETournamentMatchRules, "scoring" | "settings">): string {
  const longest = timeLimit ? `，一题最多 ${minutesText(timeLimit * maxAttempts)}` : "";
  switch (win.mode) {
    case "matchPoint": {
      // 要再猜中一题才算赢的，拿到赛点那一题不能当场赢。
      const fastest =
        Math.ceil(win.target / Math.max(exactPoints, franchisePoints)) + Number(win.clinch);
      return `最快 ${fastest} 题打完一局${longest}`;
    }
    case "clock":
      return `一局答题满 ${win.minutes} 分钟，打完手上这一题就结束${longest}`;
    case "questions":
      return `一局固定 ${win.count} 题${longest}`;
  }
}
/** 规则用在哪种对局上；`both` 是一个赛事里两种都有。 */
export type RuleContest = "duel" | "brawl" | "both";
export const contestOf = (parties: number): RuleContest => (parties > 2 ? "brawl" : "duel");
type FormatOnly = Pick<CEETournamentStage, "format">;
/** 一个阶段打的是哪种；只分组的不比赛，按一对一写。 */
export const stageContest = ({ format }: FormatOnly): RuleContest =>
  contestOf(format.kind === "split" ? 2 : format.size);
/** 整个赛事打的是哪种；赛制还没排时按一对一写。 */
export function tournamentContest(stages: readonly FormatOnly[]): RuleContest {
  const [first = "duel", ...others] = stages
    .filter(({ format }) => format.kind !== "split")
    .map(stageContest);
  return others.some((contest) => contest !== first) ? "both" : first;
}

const overtimeText = (overtime: CEETournamentScoring["overtime"]) =>
  overtime.mode === "race"
    ? `加时先猜中 ${overtime.target} 题且领先者胜`
    : "加时先赢四回合者胜，三比三重开一段";
const BRAWL_TIE_TEXT = "名次线上打平的几方一题一题加赛";
/** 打平以后怎么分出来：混战没有加时，不照规则里的加时写。 */
function tieTexts(overtime: CEETournamentScoring["overtime"], contest: RuleContest): string[] {
  switch (contest) {
    case "duel":
      return [overtimeText(overtime)];
    case "brawl":
      return [BRAWL_TIE_TEXT];
    case "both":
      return [`一对一${overtimeText(overtime)}`, `混战${BRAWL_TIE_TEXT}`];
  }
}
/** 加时怎么算赢的短写，打进加时后换掉比分旁边的获胜条件。 */
export const overtimeLabel = (overtime: CEETournamentScoring["overtime"]) =>
  overtime.mode === "race" ? `加时先猜中 ${overtime.target} 题` : "加时先赢 4 回合";
const TIE_BREAK_TEXT: Record<RuleContest, string> = {
  duel: "进加时",
  brawl: "进加赛",
  both: "进加时或加赛",
};
function bansText(bans: CEETournamentScoring["bans"], contest: RuleContest): string {
  if (!bans) return "不锁系列";
  if (bans.every === 1) return "每题独立，本方猜错的系列在本题内锁定，下一题清空";
  const cleared = [
    ...(bans.every ? [`每 ${bans.every} 题`] : []),
    ...(bans.onOvertime ? [TIE_BREAK_TEXT[contest]] : []),
    // 混战只打一局，没有换局。
    ...(bans.betweenGames && contest !== "brawl" ? ["换局"] : []),
  ];
  return `猜到过的系列对本方锁住${cleared.length ? `，${cleared.join("、")}就清空` : ""}`;
}
export function cluesText(clues: readonly CEETournamentClue[]): string[] {
  const given = CEE_TOURNAMENT_CLUES.filter((clue) => clues.includes(clue));
  if (given.length === CEE_TOURNAMENT_CLUES.length) return ["全部线索"];
  return given.length ? given.map((clue) => TOURNAMENT_CLUE_TEXT[clue]) : ["不给线索"];
}

/** 这一句说的是哪件事，配哪枚图标由界面定。 */
export type RuleTopic =
  | "points"
  | "goal"
  | "tie"
  | "bans"
  | "picker"
  | "scope"
  | "cast"
  | "extra"
  | "popularity"
  | "attempts"
  | "timer"
  | "sync"
  | "nonstop"
  | "clues"
  | "watch"
  | "reveal"
  | "start"
  | "pause";
/** 一句话就是一个数的：数写大，下面注明是什么。 */
export interface RuleFigure {
  value: number;
  unit: string;
  label: string;
}
export interface RuleLine {
  topic: RuleTopic;
  text: string;
  figure?: RuleFigure;
  /** 没有特别之处的一句：平时不写，和上一级不一样时才说。 */
  quiet?: boolean;
}
const line =
  (topic: RuleTopic) =>
  (text: string): RuleLine => ({ topic, text });
const figure = (topic: RuleTopic, label: string, value: number, unit: string): RuleLine => ({
  topic,
  text: `${label} ${value} ${unit}`,
  figure: { value, unit, label },
});
const quiet = (topic: RuleTopic, text: string): RuleLine => ({ topic, text, quiet: true });
const either = (topic: RuleTopic, on: boolean, text: string, otherwise: string): RuleLine =>
  on ? { topic, text } : quiet(topic, otherwise);
/** 从哪里出题：年份与部数、出哪些角色、另外追加的，次序同 `scopeSummary`。 */
const SCOPE_TOPICS = ["scope", "cast", "extra"] as const;
const scopeLines = (settings: CEETournamentMatchRules["settings"]): RuleLine[] =>
  scopeSummary(settings).flatMap((text, index) => (text ? [line(SCOPE_TOPICS[index]!)(text)] : []));

/** 一段规则的每一项各一句，次序按选手最关心的来。 */
function ruleLines(
  section: RuleSection,
  rules: CEETournamentMatchRules,
  contest: RuleContest
): RuleLine[] {
  switch (section) {
    case "scoring": {
      const { exactPoints, franchisePoints, win, overtime, bans } = rules.scoring;
      return [
        figure("points", "猜中", exactPoints, "分"),
        franchisePoints > 0
          ? figure("points", "猜到同系列", franchisePoints, "分")
          : quiet("points", "猜到同系列不给分"),
        line("goal")(winText(win)),
        ...tieTexts(overtime, contest).map(line("tie")),
        line("bans")(bansText(bans, contest)),
      ];
    }
    case "settings": {
      const { answerMode, maxAttempts, timeLimit, syncMode, nonstopMode } = rules.settings;
      return [
        // 裁判出题时想出谁就出谁，抽题范围不起作用。
        ...(answerMode === "manual" ? [line("picker")("裁判出题")] : scopeLines(rules.settings)),
        figure("attempts", "每题最多猜", maxAttempts, "次"),
        timeLimit ? figure("timer", "每次限时", timeLimit, "秒") : line("timer")("不限时"),
        either("sync", syncMode, "同步作答", "不同步作答"),
        either("nonstop", !nonstopMode, "首位猜中即结算", "血战模式"),
      ];
    }
    case "answerPopularity": {
      // 裁判出题时区间不起作用，等同不限。
      const text =
        rules.settings.answerMode === "random" ? popularityText(rules.answerPopularity) : null;
      return [text ? line("popularity")(text) : quiet("popularity", "角色人气不限")];
    }
    case "clues":
      return cluesText(rules.clues).map(line("clues"));
    case "flow": {
      const { spectate, autoStart, pauseOnDisconnect } = rules.flow;
      // 裁判出题的场次总要裁判先选好角色，开着自动开题也不会自己开始。
      const auto = autoStart && rules.settings.answerMode === "random";
      return [
        line("watch")(spectate === "live" ? "观众实时看到作答" : "观众在本题结束后看到作答"),
        line("reveal")("本题结束后公布答案，开 X 光时仅本场裁判和导播可提前查看"),
        either("start", auto, "人齐自动开题", "由裁判逐题开题"),
        either("pause", pauseOnDisconnect, "选手掉线时暂停", "选手掉线不暂停"),
      ];
    }
  }
}
/** 要写出来的几句；没有特别之处的不在内。 */
export const spokenRules = (
  section: RuleSection,
  rules: CEETournamentMatchRules,
  contest: RuleContest
): RuleLine[] => ruleLines(section, rules, contest).filter((entry) => !entry.quiet);
export const ruleFacts = (...args: Parameters<typeof spokenRules>): string[] =>
  spokenRules(...args).map(({ text }) => text);

/** 逐级覆盖后的整份规则。 */
export const applyRules = (
  base: CEETournamentMatchRules,
  ...overrides: readonly CEETournamentRuleOverrides[]
): CEETournamentMatchRules =>
  overrides.reduce<CEETournamentMatchRules>((rules, layer) => ({ ...rules, ...layer }), base);

/** 改一份写满的规则。它没有上一级可取消，人气两头都不限时整段不写。 */
export function patchFullRules(
  rules: CEETournamentMatchRules,
  patch: CEETournamentRuleOverrides
): CEETournamentMatchRules {
  const next = applyRules(rules, patch);
  if (!isUnlimitedPopularity(next.answerPopularity)) return next;
  const { answerPopularity: _unlimited, ...rest } = next;
  return rest;
}

/** 对局展示与复制使用实际开赛规则。没有快照时按原有层级合成，保留原始安排供编辑。 */
export function matchRules(
  base: CEETournamentMatchRules,
  stage: CEETournamentRuleOverrides | undefined,
  match: Pick<CEETournamentMatchEntry, "overrides" | "frozenRules"> | undefined
): CEETournamentMatchRules {
  if (match?.frozenRules) return match.frozenRules;
  const { bestOf: _bestOf, ...overrides } = match?.overrides ?? {};
  return applyRules(base, stage ?? {}, overrides);
}

function settingsProblem(settings: CEETournamentRuleOverrides["settings"]): string | null {
  if (!settings) return null;
  if (settings.startYear > settings.endYear) return "起始年份不能晚于结束年份";
  if (settings.useIndex && !settings.indexId) return "用目录出题，要先填好编号并同步";
  return null;
}
/** 哪几段还不能照着打，各是什么问题。分数与题数由控件限住，不会越界。 */
export function ruleProblems({
  settings,
  answerPopularity,
}: CEETournamentRuleOverrides): { section: RuleSection; text: string }[] {
  const question = settingsProblem(settings);
  const popularity = popularityProblem(answerPopularity);
  return [
    ...(question ? [{ section: "settings" as const, text: question }] : []),
    ...(popularity ? [{ section: "answerPopularity" as const, text: popularity }] : []),
  ];
}
/** 最先要改的一处；没有问题为 null。 */
export const rulesProblem = (rules: CEETournamentRuleOverrides): string | null =>
  ruleProblems(rules)[0]?.text ?? null;

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

export interface RuleVariant {
  section: RuleSection;
  facts: string[];
}
/** 说清是哪一类规则：只写「性别，人气」看不出规定的是线索。 */
export const variantText = ({ section, facts }: RuleVariant): string =>
  `${RULE_SECTION_TEXT[section]}：${facts.join("，")}`;

/** 比上一级真的不一样的那几段，每段只写变了的几句；写了覆盖但内容相同的不算。 */
export function ruleVariants(
  base: CEETournamentMatchRules,
  overrides: CEETournamentRuleOverrides,
  contest: RuleContest
): RuleVariant[] {
  const rules = applyRules(base, overrides);
  return RULE_SECTIONS.flatMap((section) => {
    const usual = ruleLines(section, base, contest).map(({ text }) => text);
    const lines = ruleLines(section, rules, contest).map(({ text }) => text);
    const changed = lines.filter((text) => !usual.includes(text));
    if (!changed.length && lines.length === usual.length) return [];
    // 线索是一份清单，只写多出来的会让人以为别的都没了，所以整份列出。
    return [{ section, facts: section === "clues" || !changed.length ? lines : changed }];
  });
}

export interface RuleSheet {
  /** 规则一样的阶段写在一起。 */
  stages: Pick<CEETournamentStage, "id" | "name">[];
  variants: RuleVariant[];
}
/** 与赛事规则不同的阶段，一样的并成一条。 */
export function stageRuleSheets(
  rules: CEETournamentMatchRules,
  stages: readonly Pick<CEETournamentStage, "id" | "name" | "format" | "rules">[]
): RuleSheet[] {
  const sheets: RuleSheet[] = [];
  for (const { id, name, format, rules: overrides } of stages) {
    const variants = ruleVariants(rules, overrides, stageContest({ format }));
    if (!variants.length) continue;
    const alike = sheets.find((sheet) => same(sheet.variants, variants));
    if (alike) alike.stages.push({ id, name });
    else sheets.push({ stages: [{ id, name }], variants });
  }
  return sheets;
}

/** 本场实际规则与当前阶段的不同之处，包含开赛后上一级规则的变化。 */
export function matchRuleVariants(
  match: Pick<CEETournamentMatchEntry, "nodeId" | "entrantIds" | "overrides" | "frozenRules"> &
    Partial<Pick<CEETournamentMatchEntry, "exhibition">>,
  rules: CEETournamentMatchRules,
  stages: readonly Pick<CEETournamentStageView, "id" | "format" | "rules" | "nodes">[]
): { bestOf: string | null; variants: RuleVariant[] } {
  const stage = stages.find(
    ({ id, nodes }) =>
      id === match.exhibition?.stageId || nodes.some((node) => node.id === match.nodeId)
  );
  const { bestOf } = match.overrides;
  const contest = stage ? stageContest(stage) : contestOf(match.entrantIds.length);
  return {
    bestOf: bestOf ? `BO${bestOf}` : null,
    variants: ruleVariants(
      applyRules(rules, stage?.rules ?? {}),
      // 实际规则是写满的一份，里面没有人气区间就是不限，不能再沿用上一级的。
      { answerPopularity: UNLIMITED_POPULARITY, ...matchRules(rules, stage?.rules, match) },
      contest
    ),
  };
}

/** 对局详情里几局几胜、怎么算赢已经另有一行：这两样是不是单独改的只说一声，其余几条照样列。 */
export function splitWinRule(
  { bestOf, variants }: ReturnType<typeof matchRuleVariants>,
  win: CEETournamentWin
): { winning: boolean; rest: RuleVariant[] } {
  const goal = winText(win);
  return {
    winning: bestOf !== null || variants.some(({ facts }) => facts.includes(goal)),
    rest: variants
      .map(({ section, facts }) => ({ section, facts: facts.filter((fact) => fact !== goal) }))
      .filter(({ facts }) => facts.length > 0),
  };
}
