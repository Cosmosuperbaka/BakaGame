import type {
  CEETournamentStageView,
  CEETournamentStanding,
  CEETournamentTableRow,
} from "@bakagame/shared";
import { ranksText, roundTitle } from "./Labels";

// ==================== 成绩排名 ====================

/**
 * 打到了哪：淘汰赛写到轮次，另写是哪个阶段；其余阶段没有轮次可比，只写阶段名。冠军写夺冠。
 * 还没定下谁打的场次不算。
 */
export function reachOf(
  { entrantId, stageId, from, settled }: CEETournamentStanding,
  stages: readonly Pick<CEETournamentStageView, "id" | "name" | "format" | "nodes">[]
): { round: string | null; stage: string } {
  const stage = stages.find(({ id }) => id === stageId)!;
  if (settled && from === 1) return { round: "夺冠", stage: stage.name };
  const { kind } = stage.format;
  const last = stage.nodes.findLast(
    ({ slots, status }) =>
      status !== "bye" && status !== "skipped" && slots.some((slot) => slot.entrantId === entrantId)
  );
  const knockout = (kind === "single" || kind === "double") && last;
  return { round: knockout ? roundTitle(last, stage) : null, stage: stage.name };
}

// ==================== 一个阶段的积分榜 ====================

export interface TableGoal {
  /** 去哪个阶段、止步或暂列；一场都没打完时留空。 */
  text: string;
  /** 剩下的怎么打都改不了了。 */
  settled: boolean;
  /** 定下来要去的阶段；止步的为 null。 */
  exit: string | null;
}
/** 一组里一场都没打完时谁也没有名次，只是照种子列着。 */
export const tableStarted = ({ table }: Pick<CEETournamentStageView, "table">) =>
  table.some(({ played }) => played > 0);

/** 一方打完去哪：可能落到的几个名次都去同一处才算定下来，否则只是暂列。 */
export function tableGoal(
  { ranks: [from, to] }: Pick<CEETournamentTableRow, "ranks">,
  exits: ReadonlyMap<number, string>
): TableGoal {
  const exit = exits.get(from) ?? null;
  for (let rank = from + 1; rank <= to; rank += 1)
    if ((exits.get(rank) ?? null) !== exit) return { text: "暂列", settled: false, exit: null };
  return { text: exit ?? "止步", settled: true, exit };
}

/** 出线线画在第几名下面、写什么：连着去同一个阶段的几名合成一句。 */
export function exitLines(exits: ReadonlyMap<number, string>): Map<number, string> {
  const lines = new Map<number, string>();
  let run: number[] = [];
  for (const rank of [...exits.keys()].sort((left, right) => left - right)) {
    if (run.length && (run.at(-1) !== rank - 1 || exits.get(rank) !== exits.get(run[0]!))) run = [];
    else if (run.length) lines.delete(run.at(-1)!);
    run.push(rank);
    lines.set(rank, `${ranksText(run)}进「${exits.get(rank)}」`);
  }
  return lines;
}

/** 名次依次比哪几样，次序与服务端排榜的一致；没有积分榜的阶段为 null。 */
export function tieOrder({ format }: Pick<CEETournamentStageView, "format">): {
  lead: string;
  steps: string[];
  note?: string;
} | null {
  if (format.kind === "swiss")
    return {
      lead: "名次依次比",
      steps: ["胜场多", "负场少", "对手分", "种子"],
      note: "对手分是打过的对手胜场减负场之和",
    };
  if (format.kind !== "league") return null;
  const lead = "同分依次比";
  if (format.size > 2) return { lead, steps: ["拿第一的次数", "拿第二的次数", "……", "种子"] };
  const games = format.bestOf > 1 ? ["局分净胜", "赢下的局数"] : [];
  return { lead, steps: ["胜场", "同分几方之间的胜场", ...games, "种子"] };
}
