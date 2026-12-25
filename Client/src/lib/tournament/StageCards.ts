import type {
  CEETournamentMatchEntry,
  CEETournamentMatchRules,
  CEETournamentPlan,
  CEETournamentStage,
  CEETournamentStageView,
  CEETournamentView,
} from "@bakagame/shared";
import { planCEETournament } from "@bakagame/shared/values";
import { connectedStages } from "./Chart";
import type { TournamentEntrants } from "./Entrants";
import { stageExits, stageParts } from "./Labels";
import { ruleVariants, stageContest, variantText } from "./Rules";
import type { StageProblem } from "./StageDraft";
import { exitLines } from "./Standings";

// ==================== 赛制图上的一张阶段卡 ====================
// 赛事页看到的与编辑器里正在改的草稿画成同一种卡片，草稿没有进度。

export interface StageProgress {
  /** 人齐了但一场都没开打的，还算没开始。 */
  status: CEETournamentStageView["status"];
  played: number;
  /** 这个阶段决出的冠军；名次还要往下一个阶段走的没有。 */
  champion: string | null;
}
export interface StageCard extends CEETournamentStage {
  /** 在图上的第几列，从 0 起。 */
  layer: number;
  /** 几方参加。 */
  entrants: number;
  /** 最多打几场。 */
  matches: number;
  /** 编辑中的草稿为 null。 */
  progress: StageProgress | null;
  /** 挂在这个阶段旁边的表演赛。 */
  exhibitions: CEETournamentMatchEntry[];
  /** 规则和赛事的哪里不一样；都一样的为空。 */
  special: string;
  /** 打完有人继续、有人到此为止。 */
  parting: boolean;
  /** 编辑时：改好才能保存的。 */
  problems: string[];
  /** 编辑时：不拦着保存、但最好看一眼的。 */
  remarks: string[];
}

/**
 * 打开时先看哪个阶段：正在打的，其次是接下来要打的，都打完了看决出冠军的最后一个；草稿不分先后。
 * 阶段按添加的次序存，先建的不一定先打，要按图上的列来挑。
 */
export function openingCard(cards: readonly StageCard[]): StageCard | undefined {
  const staged = cards
    .filter(({ progress }) => progress)
    .toSorted((left, right) => left.layer - right.layer);
  const first = (status: StageProgress["status"]) =>
    staged.find(({ progress }) => progress!.status === status);
  const last = staged.at(-1)?.layer;
  return first("running") ?? first("waiting") ?? staged.find(({ layer }) => layer === last);
}

/** 直接参赛的名额还空着几个。 */
export const freeSeats = ({ entries }: Pick<CEETournamentStage, "entries">): number =>
  entries.reduce(
    (free, entry) => free + (entry.kind === "seeds" ? entry.count - entry.entrantIds.length : 0),
    0
  );
export function freeSeatsText(stage: Pick<CEETournamentStage, "entries" | "unit">): string | null {
  const free = freeSeats(stage);
  return free > 0 ? `还差 ${free} ${stage.unit === "team" ? "支队伍" : "人"}` : null;
}

/** save：改好才能保存；start：补齐才能开打；optional：可以先不管。 */
export type StageNoteKind = "save" | "start" | "optional";
/** 编辑器里要说的话，按不处理会怎样分开；`stageId` 为 null 的说的是整个赛制。 */
export type StageNotes = Record<
  StageNoteKind,
  { stageId: string | null; name: string; message: string }[]
>;
/** 每一条都写在对应的阶段卡上，这里再汇总一遍，逐条能点过去。 */
export function stageNotes(
  stages: readonly Pick<CEETournamentStage, "id" | "name" | "unit" | "entries">[],
  { problems, remarks }: { problems: readonly StageProblem[]; remarks: readonly StageProblem[] }
): StageNotes {
  const names = new Map(stages.map(({ id, name }) => [id, name]));
  const named = (list: readonly StageProblem[]) =>
    list.map(({ stageId, message }) => ({
      stageId,
      name: (stageId && names.get(stageId)) ?? "整个赛制",
      message,
    }));
  return {
    save: named(problems),
    start: stages.flatMap((stage) => {
      const message = freeSeatsText(stage);
      return message ? [{ stageId: stage.id, name: stage.name, message }] : [];
    }),
    optional: named(remarks),
  };
}

/** 窄屏上竖着排：一条赛程接一条，同一条里谁先打谁在前，同时打的归在一档。 */
export const stageSteps = (cards: readonly StageCard[]): StageCard[][] =>
  connectedStages(cards).flatMap((track) => {
    const layers = [...new Set(track.map(({ layer }) => layer))].sort(
      (left, right) => left - right
    );
    return layers.map((layer) => track.filter((card) => card.layer === layer));
  });

/** 打完之后去哪，一处一句；到此为止的没有。 */
export function exitTexts(
  { id, format }: Pick<CEETournamentStage, "id" | "format">,
  stages: readonly Pick<CEETournamentStage, "id" | "name" | "entries">[]
): string[] {
  const exits = stageExits(id, stages);
  if (format.kind !== "split") return [...exitLines(exits).values()];
  const groups = [...new Set(exits.values())];
  return groups.length ? [`分到${groups.map((name) => `「${name}」`).join("")}`] : [];
}

export function draftCards(
  stages: readonly CEETournamentStage[],
  {
    base,
    plan = planCEETournament(stages),
    problems = plan.problems,
    remarks = [],
  }: {
    /** 赛事规则，用来认出另有规定的阶段；还没有赛事可比时不传。 */
    base?: CEETournamentMatchRules;
    plan?: CEETournamentPlan;
    problems?: readonly StageProblem[];
    remarks?: readonly StageProblem[];
  } = {}
): StageCard[] {
  return stages.map((stage) => {
    const about = (list: readonly StageProblem[]) =>
      list.flatMap(({ stageId, message }) => (stageId === stage.id ? [message] : []));
    const { layer = 0, size = 0, matches = 0 } = plan.stages.get(stage.id) ?? {};
    return {
      ...stage,
      layer,
      entrants: size,
      matches,
      progress: null,
      exhibitions: [],
      // 只分组的阶段不比赛，没有规则可言。
      special:
        base !== undefined && stage.format.kind !== "split"
          ? ruleVariants(base, stage.rules, stageContest(stage)).map(variantText).join("；")
          : "",
      parting: stageParts(stage, stages),
      problems: about(problems),
      remarks: about(remarks),
    };
  });
}

export function stageCards(
  {
    stages,
    boards,
    matches,
    rules,
  }: Pick<CEETournamentView, "stages" | "boards" | "matches" | "rules">,
  entrants: TournamentEntrants
): StageCard[] {
  const winners = boards.flatMap(({ rows }) =>
    rows.filter(({ from, to, settled }) => settled && from === 1 && to === 1)
  );
  const begun = new Set(matches.flatMap(({ nodeId, begun }) => (begun ? (nodeId ?? []) : [])));
  return draftCards(stages, { base: rules }).map((card, index) => {
    const { id, status, nodes, draws } = stages[index]!;
    const started =
      nodes.some((node) => node.status === "done" || begun.has(node.id)) ||
      draws.some((draw) => draw.status !== "scheduled");
    const champion = winners.find(({ stageId }) => stageId === id)?.entrantId;
    return {
      ...card,
      progress: {
        status: status === "running" && !started ? "waiting" : status,
        played: nodes.filter((node) => node.status === "done").length,
        champion: (champion && entrants.get(champion)?.name) || null,
      },
      exhibitions: matches.filter(({ exhibition }) => exhibition?.stageId === id),
    };
  });
}

/** 没有挂在任何阶段旁边的表演赛。 */
export const looseExhibitions = (
  matches: readonly CEETournamentMatchEntry[]
): CEETournamentMatchEntry[] => matches.filter(({ exhibition }) => exhibition?.stageId === null);
