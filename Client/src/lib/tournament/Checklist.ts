import type { CEETournamentStageView, CEETournamentView } from "@bakagame/shared";
import { SEEDS_FOCUS, tournamentManagePath, tournamentPath } from "./Labels";
import { freeSeats, freeSeatsText } from "./StageCards";

// ==================== 还差什么 ====================
// 管理页顶部的一条，也是页签上的数目：只列主办方现在就能动手的事，每件都指到能做它的地方。

export interface ChecklistItem {
  key: string;
  text: string;
  /** 过了时间还没处理的，排在最前。 */
  late: boolean;
  path: string;
}

/** 好几个阶段都有同一件事时只写一条，点过去先看第一个。 */
const stageNames = (stages: readonly Pick<CEETournamentStageView, "name">[]) =>
  stages.length > 1 ? `${stages.length} 个阶段` : `「${stages[0]!.name}」`;

/** 约好了时间、到点还没开始抽的。 */
const lateDraw =
  (now: number) =>
  ({ draws }: Pick<CEETournamentStageView, "draws">) =>
    draws.some(({ status, at }) => status === "scheduled" && at !== null && at <= now);
/** 人齐了，还没说什么时候抽。 */
const unplannedDraw = ({ drawable, draws }: Pick<CEETournamentStageView, "drawable" | "draws">) =>
  drawable.some((round) => !draws.some((draw) => draw.round === round));

/** 最近一轮约好的抽签在什么时刻；没有为 null。到了那一刻清单会多出一条。 */
export function nextDrawAt(
  stages: readonly Pick<CEETournamentStageView, "draws">[]
): number | null {
  const times = stages.flatMap(({ draws }) =>
    draws.flatMap(({ status, at }) => (status === "scheduled" && at !== null ? [at] : []))
  );
  return times.length ? Math.min(...times) : null;
}

type View = Pick<
  CEETournamentView,
  "id" | "phase" | "stages" | "players" | "members" | "matches" | "unanswered"
>;

export function tournamentChecklist(view: View, now: number): ChecklistItem[] {
  const { id, phase, stages, players, members, matches, unanswered } = view;
  const items: ChecklistItem[] = [];
  const add = (key: string, text: string, path: string, late = false) =>
    items.push({ key, text, path, late });
  const manage = (part: Parameters<typeof tournamentManagePath>[1]) =>
    tournamentManagePath(id, part);

  const expired = matches.filter(({ status }) => status === "expired").length;
  if (expired)
    add("expired", `${expired} 场过了时间还没结果`, `${manage("matches")}?show=expired`, true);
  // 押了的人在等结果，赛事打完了也要公布。
  if (unanswered) add("answers", `${unanswered} 项预测等你公布结果`, manage("predictions"));
  // 赛事已经结束：没排完、没抽完的都不必再补。
  if (phase === "finished") return items;

  const due = stages.filter(lateDraw(now));
  if (due.length)
    add(
      "late-draw",
      `${stageNames(due)}到抽签时间了`,
      `${tournamentPath(id, "bracket")}?stage=${due[0]!.id}`,
      true
    );
  const pending = members.filter(({ player }) => player === "pending").length;
  if (pending) add("pending", `${pending} 份报名待审核`, manage("people"));
  if (!stages.length) add("stages", "还没排赛制", manage("format"));
  if (!players.length) add("roster", "名单里还没有选手", manage("people"));
  const teamless = players.filter(({ teamId }) => teamId === null).length;
  if (teamless && stages.some(({ unit }) => unit === "team"))
    add("teamless", `${teamless} 名选手还没分队`, `${manage("people")}?who=teamless`);
  const short = stages.filter((stage) => freeSeats(stage) > 0);
  if (players.length && short.length)
    add(
      "seeds",
      short.length > 1
        ? `${short.length} 个阶段还有空着的名额`
        : `「${short[0]!.name}」${freeSeatsText(short[0]!)}`,
      `${manage("format")}?stage=${short[0]!.id}&${SEEDS_FOCUS}`
    );
  const undrawn = stages.filter(unplannedDraw);
  if (undrawn.length)
    add(
      "draw",
      `${stageNames(undrawn)}可以抽签了`,
      `${tournamentPath(id, "bracket")}?stage=${undrawn[0]!.id}`
    );
  const ready = stages.flatMap(({ nodes }) => nodes.filter(({ status }) => status === "ready"));
  if (ready.length)
    add("ready", `${ready.length} 场可以安排时间`, `${manage("matches")}?show=ready`);
  return items;
}
