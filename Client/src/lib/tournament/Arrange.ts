import type {
  CEETournamentCrew,
  CEETournamentMatchDraft,
  CEETournamentMatchEntry,
  CEETournamentNode,
  CEETournamentStageView,
  CEETournamentView,
} from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS as LIMITS } from "@bakagame/shared/values";
import { nodeTitle } from "./Labels";
import { rulesProblem } from "./Rules";
import { windowProblem, type MatchWindow } from "./Schedule";

// ==================== 安排对局的草稿 ====================

type Contest = CEETournamentMatchDraft["contest"];
export type ExhibitionContest = Extract<Contest, { mode: "exhibition" }>;
export interface Person {
  id: string;
  label: string;
}

/** 名单上的裁判与导播都可以。 */
export const OPEN_CREW: CEETournamentCrew = {
  refereeIds: null,
  directorIds: null,
  pauseWithoutDirector: false,
};

/** 赛制锁定后，对阵尚未确定的场次也能先定时间。已有预排只能改，不能再建。 */
export const canArrangeNode = (node: CEETournamentNode, locked: boolean): boolean =>
  locked &&
  !node.matchId &&
  !node.plan &&
  (node.status === "ready" || node.status === "pending" || node.status === "undrawn");

export const PLAN_NOTICE = "名单确定后，预排会自动转为正式对局。";

export const nodeDraft = (
  node: CEETournamentNode,
  stage: Pick<CEETournamentStageView, "format" | "nodes">,
  window: MatchWindow
): CEETournamentMatchDraft => ({
  ...window,
  title: nodeTitle(node, stage),
  contest: { mode: "node", nodeId: node.id, memberIds: null },
  bestOf: null,
  rules: {},
});
export const exhibitionDraft = (window: MatchWindow): CEETournamentMatchDraft => ({
  ...window,
  title: "",
  contest: {
    mode: "exhibition",
    stageId: null,
    sides: [
      { name: "", memberIds: [] },
      { name: "", memberIds: [] },
    ],
  },
  bestOf: null,
  rules: {},
});

// ---------- 出场的人 ----------

export interface LineupSide {
  id: string;
  name: string;
  members: Person[];
}
/** 赛程里的一场，各队可以上场的人；个人参赛没有可挑的，为空。 */
export const lineupSides = (
  { slots }: Pick<CEETournamentNode, "slots">,
  { teams, players }: Pick<CEETournamentView, "teams" | "players">
): LineupSide[] =>
  slots.flatMap(({ entrantId }) => {
    const team = teams.find(({ id }) => id === entrantId);
    if (!team) return [];
    return [{ ...team, members: players.filter(({ teamId }) => teamId === team.id) }];
  });

/** 点一下换谁上场；又都选上时记回「全员」，之后进队的人也算在内。 */
export function toggleLineup(
  chosen: readonly string[] | null,
  memberId: string,
  sides: readonly LineupSide[]
): string[] | null {
  const everyone = sides.flatMap(({ members }) => members.map(({ id }) => id));
  const next = everyone.filter(
    (id) => (chosen === null || chosen.includes(id)) !== (id === memberId)
  );
  return next.length === everyone.length ? null : next;
}

/** 能打表演赛的人：选手，加上任何工作人员。 */
export function castable({
  players,
  staff,
}: Pick<CEETournamentView, "players" | "staff">): Person[] {
  const people = new Map<string, Person>();
  for (const { id, label } of [...players, ...staff]) people.set(id, { id, label });
  return [...people.values()];
}

// ---------- 还差什么 ----------

function exhibitionProblem({ sides }: ExhibitionContest, title: string): string | null {
  if (!title.trim()) return "给这场表演赛起个标题";
  if (sides.some(({ name }) => !name.trim())) return "每一方都要有名字";
  const empty = sides.find(({ memberIds }) => !memberIds.length);
  return empty ? `「${empty.name.trim()}」还没有人` : null;
}
/** 还不能提交的原因；没有问题为 null。 */
export function arrangeProblem(
  { startAt, endAt, title, contest, rules }: CEETournamentMatchDraft,
  sides: readonly LineupSide[],
  now: number
): string | null {
  if (contest.mode === "exhibition") {
    const problem = exhibitionProblem(contest, title);
    if (problem) return problem;
  } else if (contest.memberIds) {
    const { memberIds } = contest;
    const empty = sides.find(({ members }) => !members.some(({ id }) => memberIds.includes(id)));
    if (empty) return `「${empty.name}」至少要有一人上场`;
  }
  if (endAt - startAt > LIMITS.matchWindowMs) return "开放时间太长，最多一年";
  return windowProblem({ startAt, endAt }, now) ?? rulesProblem(rules);
}

// ---------- 改了安排会牵动什么 ----------

/** 表演赛各边站着谁；赛程里的场次由赛制定，改不了。 */
const castOf = ({ contest }: CEETournamentMatchDraft): string =>
  contest.mode === "exhibition"
    ? contest.sides.map(({ memberIds }) => [...memberIds].sort().join()).join("/")
    : "";
/** 这样改会让已经押下的退回多少；不受影响为 null。 */
export function refundNotice(
  before: CEETournamentMatchDraft,
  after: CEETournamentMatchDraft,
  usualBestOf: number
): string | null {
  if (castOf(before) !== castOf(after)) return "换了人，押这一场的会全部退回";
  return (before.bestOf ?? usualBestOf) === (after.bestOf ?? usualBestOf)
    ? null
    : "改了局数，猜这一场比分的会退回";
}

// ---------- 能对一场对局做什么 ----------

const MATCH_ACTIONS = ["arrange", "substitute", "crew", "extend", "award", "remove"] as const;
export type MatchAction = (typeof MATCH_ACTIONS)[number];
/**
 * 开题之后不能再改安排、替补与删除；有了赛果只能改判，没开过题的裁定可以整场删掉重来。
 * 站点管理员开过题的也能删，删之前会列出跟着作废的。
 */
export const matchActions = (
  {
    begun,
    result,
    status,
  }: Pick<CEETournamentMatchEntry, "begun" | "result"> & {
    status?: CEETournamentMatchEntry["status"];
  },
  admin = false
): MatchAction[] =>
  MATCH_ACTIONS.filter((action) => {
    if (action === "award") return true;
    if (action === "remove") return !begun || admin;
    if (action === "substitute") return !begun && !result && status !== "expired";
    return !result && (action !== "arrange" || !begun);
  });
