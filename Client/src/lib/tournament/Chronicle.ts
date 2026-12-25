import type {
  CEETournamentChronicle,
  CEETournamentChronicleHeat,
  CEETournamentChronicleRound,
  CEETournamentChronicleSide,
  CEETournamentChronicleStage,
  CEETournamentListEntry,
} from "@bakagame/shared";
import { layoutBracket, withoutRegion, type BracketLayout, type BracketNode } from "./Bracket";
import type { TournamentEntrants } from "./Entrants";
import type { Matchup, MatchupLine, MatchupRow } from "./Matchup";
import { chronicleSide } from "./Podium";
import {
  formatTournamentDay,
  formatTournamentMonth,
  formatTournamentYear,
  tournamentDays,
} from "./Time";

// ==================== 往届记录的画法 ====================
// 往届赛事只有抄来的记录：哪一轮、谁对谁、打出几分。这里把它换成对阵图、卡片与榜单要的样子。

// ---------- 日期 ----------

/** 当年只记了哪一天，一律是北京时间，不跟着看的人换算。 */
const TIME_ZONE = "Asia/Shanghai";

export const chronicleYear = (at: number): string => formatTournamentYear(at, TIME_ZONE);
/** 改时间的地方写一句：现在写到哪一级，按哪里的钟。 */
export const CHRONICLE_TIME_HINT: Record<CEETournamentChronicle["precision"], string> = {
  year: "现在只知道是哪一年，改成准确的日子后就按日子写。",
  day: "主页与大厅只写到日子，按北京时间。",
};
/** 什么时候办的：只剩年份的只写年份。 */
export const chronicleDate = (
  { startAt, endAt }: { startAt: number; endAt: number },
  { precision }: Pick<CEETournamentChronicle, "precision">
): string =>
  precision === "year" ? chronicleYear(startAt) : tournamentDays(startAt, endAt, TIME_ZONE);

/** 展示卡上的日期：往届记录见 {@link chronicleDate}，其余按看的人所在的时区写到日子。 */
export const pastSpan = ({ startAt, endAt, chronicle }: CEETournamentListEntry): string =>
  chronicle ? chronicleDate({ startAt, endAt }, chronicle) : tournamentDays(startAt, endAt);
/** 往届赛事列在哪一段、哪一天；只知道年份的单独一段，不写日子。 */
export function pastDate({ endAt, chronicle }: CEETournamentListEntry): {
  section: string;
  day: string;
} {
  const zone = chronicle ? TIME_ZONE : undefined;
  return chronicle?.precision === "year"
    ? { section: formatTournamentYear(endAt, zone), day: "" }
    : { section: formatTournamentMonth(endAt, zone), day: formatTournamentDay(endAt, zone) };
}

/** 一轮打了哪几天：同一个月的只写一次月份。 */
export function daysText(days: readonly (string | null)[]): string {
  const known = [...new Set(days.filter((day) => day !== null))].sort();
  if (!known.length) return "";
  const [from, until] = [known[0]!, known.at(-1)!].map((day) => {
    const [, month, date] = day.split("-").map(Number);
    return { month, date };
  }) as [Record<"month" | "date", number>, Record<"month" | "date", number>];
  const start = `${from.month}月${from.date}日`;
  if (known.length === 1) return start;
  return `${start} – ${until.month === from.month ? "" : `${until.month}月`}${until.date}日`;
}

// ---------- 一场 ----------

export interface ChronicleHeat {
  id: string;
  /** 哪个阶段第几轮哪一组，点开以后是标题。 */
  title: string;
  /** 旁边的标题只写得出这几场打了哪几天，要在卡片上写明是哪一天。 */
  dated: boolean;
  heat: CEETournamentChronicleHeat;
}

const STATUS_TEXT = { absent: "缺席", forfeit: "弃赛" } as const;
/** 没到场或没打完的那一方该写什么；直通的不算。 */
const missing = ({ status }: CEETournamentChronicleSide) =>
  status === null || status === "direct" ? null : STATUS_TEXT[status];

const emptyRow = {
  regular: null,
  wins: null,
  before: null,
  points: null,
  extra: null,
  rank: null,
  won: null,
};

function duelRows(
  { sides, games, bestOf, up }: CEETournamentChronicleHeat,
  entrants: TournamentEntrants
): MatchupRow[] {
  const single = bestOf === 1 ? games[0] : undefined;
  const overtime = single?.extra;
  // 打平后换了别的办法分胜负的，两边写一样的分看不出谁赢。
  const tied = single !== undefined && !overtime && single.scores[0] === single.scores[1];
  return sides.map((side, index) => {
    const won = up > 0 ? index < up : null;
    // 一局定胜负看得分；多局制大数是赢下的局数。
    const score = single
      ? single.scores[index]!
      : games.filter(({ winner }) => winner === index).length;
    const judged = !games.length || tied;
    return {
      ...emptyRow,
      entrantId: side.entrantId,
      name: chronicleSide(side, entrants).name,
      score: judged ? null : (overtime?.[index] ?? score),
      regular: overtime ? score : null,
      points: tied ? score : null,
      verdict: judged && won !== null ? (won ? "胜" : "负") : null,
      rank: index + 1,
      won,
    };
  });
}

/** 这一场的分：开局自带的与扣回的都算进去，带进来的积分与名次加分不算。 */
const heatScore = ({ score, adjust }: CEETournamentChronicleSide) =>
  score === null ? null : score + adjust;

/** 得分与名次加分都一样的并列；只留下名单的没有名次，没决出胜负的也不写。 */
function brawlRows(
  { sides, up }: CEETournamentChronicleHeat,
  entrants: TournamentEntrants
): MatchupRow[] {
  let rank = 0;
  return sides.map((side, index) => {
    const score = heatScore(side);
    const above = sides[index - 1];
    if (!above || heatScore(above) !== score || above.bonus !== side.bonus) rank = index + 1;
    return {
      ...emptyRow,
      entrantId: side.entrantId,
      name: chronicleSide(side, entrants).name,
      score,
      verdict: score === null ? missing(side) : null,
      rank: up > 0 && score !== null ? rank : null,
      won: up > 0 ? index < up : null,
    };
  });
}

/** 一场画成卡片要的样子。 */
export function chronicleMatchup(
  { heat, dated }: Pick<ChronicleHeat, "heat" | "dated">,
  entrants: TournamentEntrants
): Matchup {
  const { sides, games, bestOf, up, day } = heat;
  const duel = sides.length === 2;
  const awarded = duel && !games.length;
  const reason = awarded ? (sides.map(missing).find(Boolean) ?? "") : "";
  return {
    status: "done",
    rows: duel ? duelRows(heat, entrants) : brawlRows(heat, entrants),
    cut: !duel && up > 0 && up < sides.length ? up : null,
    bestOf,
    game: null,
    caption: [reason, dated ? daysText([day]) : ""].filter(Boolean).join(" · "),
    special: false,
    awarded,
  };
}

const signed = (value: number) => (value < 0 ? `${value}` : `+${value}`);
/** 一路累计的积分是怎么来的：打这一场之前有多少，这一场得了多少，按名次又加了多少。 */
function pointsLine({ carry, bonus }: CEETournamentChronicleSide, shown: number | null): string {
  const parts = [
    ...(carry ? [`带入 ${carry}`] : []),
    ...(shown === null ? [] : [`本场 ${shown}`]),
    ...(bonus ? [`名次加分 ${bonus}`] : []),
  ];
  const total = `累计 ${carry + (shown ?? 0) + bonus}`;
  return parts.length > 1 ? `${total}（${parts.join(" + ")}）` : total;
}
/** 名字下面的一行：谁出场，这个分是怎么来的。 */
export function chronicleLine(
  side: CEETournamentChronicleSide,
  heat: Pick<CEETournamentChronicleHeat, "sides">,
  entrants: TournamentEntrants
): MatchupLine {
  const { score, adjust, status, note } = side;
  const accumulating = heat.sides.some((other) => other.carry || other.bonus);
  const text = [
    chronicleSide(side, entrants).members.join("、"),
    status === "direct" ? "直通决赛" : "",
    accumulating ? pointsLine(side, heatScore(side)) : "",
    adjust && score !== null
      ? adjust > 0
        ? `打出 ${score} 分，开局 ${signed(adjust)}`
        : `打出 ${score} 分，扣回 ${-adjust}`
      : "",
    note ?? "",
  ]
    .filter(Boolean)
    .join(" · ");
  // 混战的写在得分那一列；一对一的那里写的是胜负。
  return { text, tag: heat.sides.length === 2 ? missing(side) : null };
}

// ---------- 一个阶段 ----------

export interface ChroniclePool {
  /** 瑞士轮：开打前的胜负数。 */
  record: [number, number] | null;
  heats: ChronicleHeat[];
}
export type ChronicleExit = CEETournamentChronicleRound["exits"][number];
export interface ChronicleColumn {
  key: string;
  title: string;
  /** 几局定胜负、哪几天打的。 */
  note: string;
  pools: ChroniclePool[];
  /** 上一轮打完就定下去向的几方，晋级的在上、淘汰的在下。 */
  exits: ChronicleExit[];
}
export interface ChronicleNode extends BracketNode {
  entry: ChronicleHeat;
  heading: { title: string; note: string };
}
export type ChronicleBoard =
  /** 一对一的淘汰赛：谁从哪一场来都推得出，画成树。 */
  | { kind: "tree"; layout: BracketLayout<ChronicleNode> }
  /** 一轮一列；混战的双败分成两排。 */
  | { kind: "rounds"; regions: Array<{ title: string | null; columns: ChronicleColumn[] }> }
  /** 只有一轮：几场并排，轮次名就是阶段名，不再写。 */
  | { kind: "single"; heats: ChronicleHeat[]; exits: ChronicleExit[] };
export interface ChronicleStage {
  key: string;
  name: string;
  note: string | null;
  /** 什么时候打的；一轮一列的写在各列上，这里为空。 */
  days: string;
  board: ChronicleBoard;
  table: CEETournamentChronicleStage["table"];
  /** 全部场次，点开一场时按编号找。 */
  heats: ChronicleHeat[];
}

type Rounds = Array<CEETournamentChronicleRound & { entries: ChronicleHeat[] }>;
const seriesText = (heats: readonly CEETournamentChronicleHeat[]) =>
  heats.some(({ bestOf }) => bestOf > 1) ? `BO${heats[0]!.bestOf}` : "";

function treeOf(rounds: Rounds): BracketLayout<ChronicleNode> {
  const double = rounds.some(({ lane }) => lane === "lower");
  const played = new Map<string, number>();
  /** 每一方最近打的是哪一场、第几名：他从那里来。 */
  const latest = new Map<string, { node: string; rank: number }>();
  const nodes = rounds.flatMap(({ lane: written, name, heats, entries }) => {
    // 没有败者组时，决赛就是胜者往后走的最后一轮。
    const lane = written === "final" && !double ? "upper" : written!;
    const round = (played.get(lane) ?? 0) + 1;
    played.set(lane, round);
    const heading = { title: withoutRegion(name), note: seriesText(heats) };
    const drawn = entries.map((entry): ChronicleNode => ({
      id: entry.id,
      lane,
      round,
      slots: entry.heat.sides.map(({ entrantId }) => ({ source: latest.get(entrantId) ?? null })),
      entry,
      heading,
    }));
    for (const { id, heat } of entries)
      heat.sides.forEach(({ entrantId }, index) =>
        latest.set(entrantId, { node: id, rank: index + 1 })
      );
    return drawn;
  });
  return layoutBracket(nodes, ({ heading }) => heading);
}

const recordKey = (record: [number, number] | null) => record?.join(":") ?? "";
function columnsOf(rounds: Rounds): ChronicleColumn[] {
  const columns = rounds.map((round, index): ChronicleColumn => {
    const pools = new Map<string, ChroniclePool>();
    for (const entry of round.entries) {
      const { record } = entry.heat;
      const pool = pools.get(recordKey(record));
      if (pool) pool.heats.push(entry);
      else pools.set(recordKey(record), { record, heats: [entry] });
    }
    return {
      key: `${index}`,
      title: withoutRegion(round.name),
      note: [seriesText(round.heats), round.note ?? daysText(round.heats.map(({ day }) => day))]
        .filter(Boolean)
        .join(" · "),
      pools: [...pools.values()],
      exits: rounds[index - 1]?.exits ?? [],
    };
  });
  // 最后一轮打完的几方没有下一列可写，另起一列。
  const last = rounds.at(-1)!.exits;
  return last.length
    ? [...columns, { key: "exits", title: "去向", note: "", pools: [], exits: last }]
    : columns;
}

function kindOf(rounds: readonly CEETournamentChronicleRound[]): ChronicleBoard["kind"] {
  if (rounds.length === 1) return "single";
  const paired = rounds.every(
    ({ lane, heats }) => lane !== null && heats.every(({ sides }) => sides.length === 2)
  );
  return paired ? "tree" : "rounds";
}
function boardOf(kind: ChronicleBoard["kind"], rounds: Rounds): ChronicleBoard {
  if (kind === "single") return { kind, heats: rounds[0]!.entries, exits: rounds[0]!.exits };
  if (kind === "tree") return { kind, layout: treeOf(rounds) };
  const lower = rounds.filter(({ lane }) => lane === "lower");
  const upper = rounds.filter(({ lane }) => lane !== "lower");
  return {
    kind,
    regions: lower.length
      ? [
          { title: "胜者组", columns: columnsOf(upper) },
          { title: "败者组", columns: columnsOf(lower) },
        ]
      : [{ title: null, columns: columnsOf(upper) }],
  };
}

const REGION_TEXT: Partial<Record<NonNullable<CEETournamentChronicleRound["lane"]>, string>> = {
  upper: "胜者组",
  lower: "败者组",
};

export function chronicleStages({
  stages,
}: Pick<CEETournamentChronicle, "stages">): ChronicleStage[] {
  return stages.map((stage, at) => {
    const double = stage.rounds.some(({ lane }) => lane === "lower");
    const kind = kindOf(stage.rounds);
    // 一轮一列的把日子写在各列上，其余写在阶段名旁边。
    const headed =
      kind === "rounds"
        ? stage.rounds.map(({ heats }) => heats.map(({ day }) => day))
        : stage.rounds.map(() => stage.rounds.flatMap(({ heats }) => heats.map(({ day }) => day)));
    const rounds = stage.rounds.map((round, index) => {
      const region = double && round.lane ? (REGION_TEXT[round.lane] ?? "") : "";
      const name = round.name === stage.name ? "" : region + withoutRegion(round.name);
      return {
        ...round,
        entries: round.heats.map((heat, order) => ({
          id: `${at}-${index}-${order}`,
          title: [stage.name, name, heat.name].filter(Boolean).join(" · "),
          dated: new Set(headed[index]).size > 1,
          heat,
        })),
      };
    });
    return {
      key: `${at}`,
      name: stage.name,
      note: stage.note,
      days: kind === "rounds" ? "" : daysText(headed[0]!),
      board: boardOf(kind, rounds),
      table: stage.table,
      heats: rounds.flatMap(({ entries }) => entries),
    };
  });
}

// ---------- 名次与奖项 ----------

/** 各个奖项给了谁，次序同记录：最有价值选手在前。 */
export function chronicleStars(
  { stars }: Pick<CEETournamentChronicle, "stars">,
  entrants: TournamentEntrants
): Array<{ title: string; names: string[] }> {
  return [...new Set(stars.map(({ title }) => title))].map((title) => ({
    title,
    names: stars
      .filter((star) => star.title === title)
      .map(({ memberId }) => entrants.get(memberId)!.name),
  }));
}
