import type {
  CEETournamentMatchEntry,
  CEETournamentNode,
  CEETournamentStageView,
  CEETournamentView,
} from "@bakagame/shared";
import type { TournamentEntrants } from "./Entrants";
import { roundTitle } from "./Labels";
import { matchTitle } from "./Locate";
import { matchup, nodeMatchup, type Matchup } from "./Matchup";

// ==================== 管理页的对局列表 ====================
// 按「要不要处理」分成几段，段里按阶段与轮次归组；还凑不齐人的只记一个数。

export const PROGRAM_STATES = ["expired", "live", "ready", "waiting", "done"] as const;
export type ProgramState = (typeof PROGRAM_STATES)[number];

export interface ProgramRow {
  key: string;
  nodeId: string | null;
  match: CEETournamentMatchEntry | undefined;
  /** 单独说起这一场时怎么叫。 */
  title: string;
  state: ProgramState;
  matchup: Matchup;
}
/** 同一阶段、同一轮的几场。 */
export interface ProgramRound {
  key: string;
  title: string;
  rows: ProgramRow[];
}
interface ProgramStage {
  /** 表演赛另成一组，没有编号。 */
  id: string | null;
  name: string;
  rounds: ProgramRound[];
  /** 还凑不齐人、或在等抽签，现在排不了的有几场。 */
  later: number;
}

type View = Pick<CEETournamentView, "locked" | "stages" | "matches">;

function nodeRow(
  node: CEETournamentNode,
  stage: CEETournamentStageView,
  view: View,
  entrants: TournamentEntrants,
  now: number
): ProgramRow[] {
  const match = view.matches.find(({ nodeId }) => nodeId === node.id);
  // 赛制没锁定之前一场也排不了，人齐了也还不算「待安排」。
  if (!match && !(view.locked && node.status === "ready")) return [];
  return [
    {
      key: node.id,
      nodeId: node.id,
      match,
      title: matchTitle(node, stage, match),
      state: match?.status ?? "ready",
      matchup: nodeMatchup(node, match, stage, view.stages, entrants, now),
    },
  ];
}

function stageProgram(
  stage: CEETournamentStageView,
  view: View,
  entrants: TournamentEntrants,
  now: number
): ProgramStage {
  const rounds = new Map<string, ProgramRound>();
  let later = 0;
  for (const node of stage.nodes) {
    const rows = nodeRow(node, stage, view, entrants, now);
    if (!rows.length) {
      if (["pending", "undrawn", "ready"].includes(node.status)) later += 1;
      continue;
    }
    const key = `${node.lane} ${node.round}`;
    const round = rounds.get(key) ?? { key, title: roundTitle(node, stage), rows: [] };
    round.rows.push(...rows);
    rounds.set(key, round);
  }
  return { id: stage.id, name: stage.name, rounds: [...rounds.values()], later };
}

export function tournamentProgram(
  view: View,
  entrants: TournamentEntrants,
  now: number
): ProgramStage[] {
  const exhibitions = view.matches.filter(({ exhibition }) => exhibition);
  return [
    ...view.stages
      .filter(({ format }) => format.kind !== "split")
      .map((stage) => stageProgram(stage, view, entrants, now)),
    ...(exhibitions.length
      ? [
          {
            id: null,
            name: "表演赛",
            later: 0,
            rounds: exhibitions.map((match) => ({
              key: match.id,
              title: match.title,
              rows: [
                {
                  key: match.id,
                  nodeId: null,
                  match,
                  title: match.title,
                  state: match.status,
                  matchup: matchup(match, entrants, now),
                },
              ],
            })),
          },
        ]
      : []),
  ];
}

export const programRows = (stages: readonly ProgramStage[]): ProgramRow[] =>
  stages.flatMap(({ rounds }) => rounds.flatMap(({ rows }) => rows));

/** 只看其中一种，或全部还没打完的。 */
export type ProgramFilter = ProgramState | "open";

/** 同一种情形的对局：过期的在最前，打完的在最后。 */
export interface ProgramSection {
  state: ProgramState;
  count: number;
  groups: ProgramRound[];
}
export const programSections = (
  stages: readonly ProgramStage[],
  filter: ProgramFilter
): ProgramSection[] =>
  PROGRAM_STATES.filter((state) =>
    filter === "open" ? state !== "done" : state === filter
  ).flatMap((state) => {
    const groups = stages.flatMap(({ id, name, rounds }) =>
      rounds.flatMap(({ key, title, rows }) => {
        const same = rows.filter((row) => row.state === state);
        return same.length
          ? [{ key: `${id} ${key}`, title: `${name} · ${title}`, rows: same }]
          : [];
      })
    );
    const count = groups.reduce((sum, { rows }) => sum + rows.length, 0);
    return count ? [{ state, count, groups }] : [];
  });

/** 还排不了的有几场，分别在哪个阶段；都排得了为 null。 */
export function laterText(stages: readonly ProgramStage[]): string | null {
  const waiting = stages.filter(({ later }) => later > 0);
  const total = waiting.reduce((sum, { later }) => sum + later, 0);
  if (!total) return null;
  const where =
    waiting.length > 1
      ? `：${waiting.map(({ name, later }) => `${name} ${later} 场`).join("、")}`
      : "";
  return `${waiting.length > 1 ? "还" : `${waiting[0]!.name}还`}有 ${total} 场要等前面打完、定下对阵才能安排${where}`;
}
