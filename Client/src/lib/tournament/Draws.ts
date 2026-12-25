import type {
  CEETournamentDrawView,
  CEETournamentStage,
  CEETournamentStageView,
} from "@bakagame/shared";
import { ceeTournamentDrawRounds, shareCEETournament } from "@bakagame/shared/values";
import { drawsPlaces, groupTitles } from "./Labels";

type Draw = CEETournamentDrawView;
type Stage = CEETournamentStageView;

/** 摆上抽签台的是哪一轮：正在抽的，其次是最先约好的。 */
export const stageDraw = ({ draws }: Pick<Stage, "draws">): Draw | null =>
  draws.find(({ status }) => status === "drawing") ??
  draws
    .filter(({ status }) => status === "scheduled")
    .sort((left, right) => left.at! - right.at!)[0] ??
  null;

/** 要摆出来给大家看的各轮抽签：正在抽的在前，其余按约好的先后。 */
export const upcomingDraws = <S extends Pick<Stage, "draws">>(
  stages: readonly S[]
): { stage: S; draw: Draw }[] =>
  stages
    .flatMap((stage) =>
      stage.draws.filter(({ status }) => status !== "done").map((draw) => ({ stage, draw }))
    )
    .sort(
      (left, right) =>
        Number(right.draw.status === "drawing") - Number(left.draw.status === "drawing") ||
        left.draw.at! - right.draw.at!
    );

// ---------- 台下的空位 ----------

/** 一组（或一场）的签位，没揭晓的为 null。 */
export interface DrawGroup {
  title: string;
  slots: readonly (string | null)[];
}
const blank = (size: number) => Array.from({ length: size }, () => null);

/** 还没开始抽时先摆好空位；算不出各场几方的就先不摆。 */
function blankGroups({ total }: Draw, { format, seats }: Pick<Stage, "format" | "seats">) {
  const count = total || seats.length;
  if (format.kind === "split") return shareCEETournament(count, format.groups).map(blank);
  if (drawsPlaces({ format })) return [blank(count)];
  return format.size === 2 ? Array.from({ length: Math.floor(total / 2) }, () => blank(2)) : [];
}
/** 一轮分成的各组（或各场）叫什么。 */
export function roundTitles(
  stage: Pick<Stage, "id" | "format">,
  sizes: readonly number[],
  stages: readonly Pick<CEETournamentStage, "id" | "name" | "entries">[]
): string[] {
  if (drawsPlaces(stage)) return sizes.map(() => "签位");
  return stage.format.kind === "split"
    ? groupTitles(stage.id, sizes, stages)
    : sizes.map((size, index) => (size > 1 ? `第 ${index + 1} 场` : "轮空"));
}
export function drawGroups(
  draw: Draw,
  stage: Pick<Stage, "id" | "format" | "seats">,
  stages: readonly Pick<CEETournamentStage, "id" | "name" | "entries">[]
): DrawGroup[] {
  const groups = draw.groups.length ? draw.groups : blankGroups(draw, stage);
  const titles = roundTitles(
    stage,
    groups.map((slots) => slots.length),
    stages
  );
  return groups.map((slots, index) => ({ title: titles[index]!, slots }));
}
/** 台下一行排几组：不超过 `most`；组数不多时不让最后一组单独掉到下一行。 */
export function drawColumns(count: number, most: number): number {
  if (count <= most) return count;
  if (count > most * 3) return most;
  const options = Array.from({ length: most - 1 }, (_, index) => most - index);
  return (
    // 两行摆得下又能排满的，宁可少排一列。
    options.find((columns) => count === columns * 2) ??
    options.find((columns) => count % columns !== 1) ??
    most
  );
}
/** 签池：分组抽签一档一行，每一档各组分到一个；其余不分档。 */
export function drawPots(
  { pool }: Pick<Draw, "pool">,
  { format }: Pick<Stage, "format">
): string[][] {
  if (format.kind !== "split") return [pool];
  const { groups } = format;
  return Array.from({ length: Math.ceil(pool.length / groups) }, (_, pot) =>
    pool.slice(pot * groups, (pot + 1) * groups)
  );
}
/** 这个阶段的头一轮：谁都还没在这里交过手。 */
const isFirstRound = (round: string): boolean => ["g1", "r1", "u1"].includes(round);

export function drawRule(stage: Pick<Stage, "format" | "seats">, round: string): string {
  if (stage.format.kind === "split") return "按种子分档，同一档分到不同的组";
  if (drawsPlaces(stage)) return "抽的是签位，一次抽完，各轮对手跟着定下来";
  if (!isFirstRound(round)) return "对手随机抽，尽量不碰上交过手的";
  // 都从同一个阶段出来的，怎么抽都会碰上。
  const sources = new Set(stage.seats.map(({ from }) => from?.stageId));
  return sources.size > 1 ? "对手随机抽，尽量不碰上同一个阶段出来的" : "对手随机抽";
}
type Spot = readonly [group: number, slot: number];

/** 一签的去处：抽签位的写几号，其余的写哪一组、哪一场。 */
export const drawPlace = (
  stage: Pick<Stage, "format">,
  groups: readonly DrawGroup[],
  [group, slot]: Spot
): string => (drawsPlaces(stage) ? `${slot + 1} 号签位` : groups[group]!.title);

/** 把去处说成一句话：翻开的说是谁抽到了哪里，还没翻开的说下一签去哪里。 */
export function drawSpot(
  stage: Pick<Stage, "format">,
  groups: readonly DrawGroup[],
  spot: Spot,
  name: string | null
): string {
  const place = drawPlace(stage, groups, spot);
  if (drawsPlaces(stage)) return name === null ? `下一签是 ${place}` : `${name}抽到 ${place}`;
  // 一场只有一方的是轮空，不说「进轮空」。
  const bye = stage.format.kind !== "split" && groups[spot[0]]!.slots.length === 1;
  return `${name ?? "下一签"}${bye ? "" : "进"}${place}`;
}

// ---------- 主办方安排抽签 ----------

/** 还没抽的一轮：人齐了没有，约没约过。 */
export interface DrawPlan {
  round: string;
  ready: boolean;
  plan: Draw | null;
}
export function drawPlans(
  stage: Pick<Stage, "format" | "pairing" | "seats" | "draws" | "drawable">
): DrawPlan[] {
  const { pairing, seats, draws, drawable } = stage;
  if (pairing !== "draw") return [];
  return ceeTournamentDrawRounds(stage, seats.length).flatMap((round) => {
    const plan = draws.find((draw) => draw.round === round) ?? null;
    if (plan && plan.status !== "scheduled") return [];
    return [{ round, ready: drawable.includes(round), plan }];
  });
}
