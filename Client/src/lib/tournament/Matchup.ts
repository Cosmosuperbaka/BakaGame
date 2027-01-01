import type {
  CEETournamentLiveScore,
  CEETournamentMatchEntry,
  CEETournamentNode,
  CEETournamentPlaying,
  CEETournamentStageView,
} from "@bakagame/shared";
import { matchEntrants, type TournamentEntrants } from "./Entrants";
import {
  PLACING_WAIT,
  slotText,
  TOURNAMENT_MATCH_STATUS_TEXT,
  type TournamentMatchStatus,
} from "./Labels";
import { formatMatchTime, formatPlanned } from "./Time";
import { substitutionTagByEntrant } from "./Substitutions";

// ==================== 一场对局画成卡片要的东西 ====================
// 对阵图、观战选场条与对局详情共用：谁对谁、比分是多少、谁赢了。

export interface MatchupRow {
  /** 席位还没定下是谁为 null，`name` 写的是他从哪里来。 */
  entrantId: string | null;
  name: string;
  /**
   * 最大的那个数，和比分板上一样：正在打的是眼下这一局的得分；打完的多局制是赢下的局数，一局定胜负是得分。
   * 一对一打进加时的，是常规时间与加时加起来的总分。还没有、或结果是裁定的为 null。
   */
  score: number | null;
  /** 一对一打进加时的，加时里的得分：胜负只看它，常规时间两边可以差着几分，总分高的不一定赢。其余为 null。 */
  overtime: number | null;
  /** 多局制正在打时已经赢下几局，画成圆点；其余为 null。 */
  wins: number | null;
  /**
   * 没有比分时写在那个位置上的：裁定的不看打到几比几，写判谁胜谁负；往届记录里没到场、没打完的写明。
   * 有比分、或名次不分胜负的为 null。
   */
  verdict: "胜" | "负" | "缺席" | "弃赛" | null;
  /** 裁定之前已经打出来的比分，算法同 `score`；一局都没打为 null。 */
  before: number | null;
  /** 往届记录里打平、又没记加时的，胜负之外补一个得分；其余为 null。 */
  points: number | null;
  /** 混战加赛里的得分：只在打平的几方之间分先后，大数仍是原来的得分。没进加赛的为 null。 */
  extra: number | null;
  /** 名次，从 1 起，并列的相同；还没有结果为 null。 */
  rank: number | null;
  /** 有了结果之后，这一方算不算胜（晋级、留在胜者组或记一胜）；只论名次不分胜负的为 null。 */
  won: boolean | null;
  /** 本场该方有替补时，紧凑卡片上的替补短标签（单人写姓名，多人写人数）。 */
  sub?: string | null;
}
/** 名字下面的一行小字：队员、替补，或这个分是怎么来的；`tag` 是没到场、没打完这样要一眼看见的。 */
export interface MatchupLine {
  text: string;
  tag?: string | null;
}
export interface Matchup {
  status: TournamentMatchStatus;
  /** 对局有了结果或已经开打时按名次排，否则按席位的次序。 */
  rows: MatchupRow[];
  /** 混战：名次线画在第几行下面，线以上算胜；一对一不画。 */
  cut: number | null;
  bestOf: number;
  /** 多局制正在打第几局。 */
  game: number | null;
  /** 什么时候打、打到哪、怎么结束的；还没排对局的写在等什么。 */
  caption: string;
  /** 正在打的到了第几题。第几局、是不是加时写在比分下面，这里不重复；没在打、还没开题为 null。 */
  step: string | null;
  /** 这一场的规则与所在阶段不同。 */
  special: boolean;
  /** 结果是裁定出来的，不是打出来的。 */
  awarded: boolean;
}

/** 详情与场外预览共用的出场名单，替补按本场安排写入，保留原选手。 */
export function matchDetailLines(
  match: CEETournamentMatchEntry | undefined,
  shown: Matchup,
  entrants: TournamentEntrants
) {
  const subs = match?.substitutions ?? [];
  const entries = match
    ? matchEntrants(match, entrants)
    : shown.rows.flatMap(({ entrantId }) => (entrantId && entrants.get(entrantId)) || []);
  return new Map(
    entries.map(({ id, members }) => {
      const sideSubs = subs.filter((sub) => sub.entrantId === id);
      if (!sideSubs.length) return [id, { text: members.join("、") }] as const;
      if (!members.length) {
        const text = sideSubs.map((sub) => `${sub.label} 替补出场`).join("、");
        return [id, { text, tag: "替补" }] as const;
      }
      const byOriginal = new Map(sideSubs.map((sub) => [sub.originalLabel, sub]));
      const text = members
        .map((name) => {
          const sub = byOriginal.get(name);
          return sub ? `${sub.label}（代 ${sub.originalLabel}）` : name;
        })
        .join("、");
      return [id, { text, tag: "有替补" }] as const;
    })
  );
}

/** 还没有比分与结果的一方。 */
const BLANK = {
  score: null,
  overtime: null,
  wins: null,
  verdict: null,
  before: null,
  points: null,
  extra: null,
  rank: null,
  won: null,
  sub: null,
} satisfies Omit<MatchupRow, "entrantId" | "name">;

/** 打到哪了。`game` 是第几局，一局定胜负的不写。 */
function progressText(
  { game, question, betweenGames, scores, extra }: CEETournamentLiveScore,
  series: boolean
) {
  // 打完一局、下一局还没开：和比分板一样，仍说打完的这一局。
  if (betweenGames) return `第 ${game} 局结束`;
  const extended = !extra ? "" : scores.length > 2 ? "加赛" : "加时";
  const part = `${series ? `第 ${game} 局` : ""}${extended}`;
  return [part, question === null ? "" : `第 ${question} 题`].filter(Boolean).join(" · ");
}

/** 比分下面已经写着第几局、是不是加时，只说到了第几题；混战没有那一行，加赛写在这里。 */
function stepText({ game, question, betweenGames, scores, extra }: CEETournamentLiveScore) {
  if (betweenGames) return `第 ${game} 局结束`;
  const playoff = extra && scores.length > 2 ? "加赛" : "";
  return (
    [playoff, question === null ? "" : `第 ${question} 题`].filter(Boolean).join(" · ") || null
  );
}

function captionOf(
  { status, live, result, startAt, bestOf, entrantIds }: CEETournamentMatchEntry,
  now: number
) {
  if (status === "expired") return TOURNAMENT_MATCH_STATUS_TEXT.expired;
  if (status === "live" && live) return progressText(live, bestOf > 1);
  if (status === "waiting" && now > startAt)
    return `${formatPlanned("原定", startAt, now)}，还没开始`;
  const time = formatMatchTime(startAt, now);
  if (result?.reason === "awarded") return `裁定 · ${time}`;
  const extended = bestOf === 1 && entrantIds.length === 2 && result?.games.at(-1)?.extra;
  return extended ? `加时 · ${time}` : time;
}

/** 一对一的一局：总分是常规时间加上加时；赢家只看加时，没打加时的看得分。 */
export function duelGame({
  scores,
  extra,
}: {
  scores: readonly (number | null)[];
  extra: readonly (number | null)[] | null;
}): { totals: (number | null)[]; winner: number | null } {
  const [left, right] = (extra ?? scores).map((score) => score ?? 0) as [number, number];
  return {
    totals: scores.map((score, index) => (score === null ? null : score + (extra?.[index] ?? 0))),
    winner: left === right ? null : Number(right > left),
  };
}

/** 从高到低的名次表换成每一方的名次，并列的相同。 */
export function ranksOf(ranking: readonly (readonly string[])[]): Map<string, number> {
  const ranks = new Map<string, number>();
  for (const batch of ranking) {
    const rank = ranks.size + 1;
    for (const id of batch) ranks.set(id, rank);
  }
  return ranks;
}

function playedRows(
  match: CEETournamentMatchEntry,
  entrants: TournamentEntrants,
  up: number
): MatchupRow[] {
  const { live, result, bestOf } = match;
  const ranks = ranksOf(result?.ranking ?? []);
  const single = bestOf === 1;
  const game = live ?? result?.games.at(-1);
  const awarded = result?.reason === "awarded";
  const extra = (single || live ? game?.extra : null) ?? null;
  const overtime = match.entrantIds.length === 2 ? extra : null;
  const subTags = substitutionTagByEntrant(match.substitutions);
  return matchEntrants(match, entrants).map(({ id, name }, index) => {
    const rank = ranks.get(id) ?? null;
    const won = rank === null || up === 0 ? null : rank <= up;
    const points = (single || live ? game?.scores : result?.wins)?.[index] ?? null;
    const late = overtime?.[index] ?? null;
    const score = points === null ? null : points + (late ?? 0);
    return {
      entrantId: id,
      name,
      score: awarded ? null : score,
      overtime: late,
      wins: single || !live ? null : (live.wins[index] ?? null),
      verdict: !awarded || won === null ? null : won ? "胜" : "负",
      before: awarded && result.games.length ? score : null,
      points: null,
      extra: overtime || awarded ? null : (extra?.[index] ?? null),
      rank,
      won,
      sub: subTags.get(id) ?? null,
    };
  });
}

/** 各方排在第几，次序同 entrantIds：打完的照赛果，正在打的照此刻的名次；还没开打为 null。 */
function placesOf({ live, result, entrantIds }: CEETournamentMatchEntry): readonly number[] | null {
  if (live) return live.ranks;
  if (!result) return null;
  const ranks = ranksOf(result.ranking);
  return entrantIds.map((id) => ranks.get(id) ?? Infinity);
}
/** 混战按名次排；一对一两行不换位置，看的人不用重新找。`places` 的次序同 `rows`。 */
function ordered(rows: MatchupRow[], places: readonly number[] | null): MatchupRow[] {
  if (rows.length <= 2 || !places) return rows;
  return rows
    .map((row, index) => ({ row, place: places[index]! }))
    .sort((left, right) => left.place - right.place)
    .map(({ row }) => row);
}
/** 名次线画在第几行下面：跨在线上的几方并列时画到整组之后，不从名次一样的两方中间穿过去。 */
export function cutAfter(places: readonly number[], line: number): number {
  const sorted = [...places].sort((left, right) => left - right);
  return sorted.lastIndexOf(sorted[line - 1]!) + 1;
}

/** 多场尚未排定对阵时，按轮次与配对方式给空席位一个看得懂的占位说明。 */
function pendingSlotText(
  node: CEETournamentNode,
  stage: Pick<CEETournamentStageView, "pairing">
): string {
  if (node.lane === "lower" && node.round === 1) return "胜者组落败方";
  if (node.lane === "final") return "前轮晋级";
  if (node.round > 1) return "上一轮晋级";
  if (stage.pairing === "manual") return "待排席位";
  return stage.pairing === "draw" ? "待抽签" : "待定";
}

function unplacedSlotRow(
  slot: CEETournamentNode["slots"][number],
  fallbackSeat: { seat: CEETournamentStageView["seats"][number]; index: number } | undefined,
  node: CEETournamentNode,
  stage: Pick<CEETournamentStageView, "format" | "pairing" | "nodes" | "seats">,
  stages: readonly Pick<CEETournamentStageView, "id" | "name">[],
  entrants: TournamentEntrants,
  singleMatch: boolean
): MatchupRow {
  if (slot.entrantId) {
    return {
      ...BLANK,
      entrantId: slot.entrantId,
      name: entrants.get(slot.entrantId)?.name ?? slotText(slot.source, stage, stages),
    };
  }
  if (slot.source) {
    return { ...BLANK, entrantId: null, name: slotText(slot.source, stage, stages) };
  }
  if (singleMatch && fallbackSeat) {
    const id = fallbackSeat.seat.entrantId;
    if (id) {
      return { ...BLANK, entrantId: id, name: entrants.get(id)?.name ?? "待定" };
    }
    return {
      ...BLANK,
      entrantId: null,
      name: slotText({ seed: fallbackSeat.index }, stage, stages),
    };
  }
  return { ...BLANK, entrantId: null, name: pendingSlotText(node, stage) };
}

/** 预排只定了时间，对阵仍要等上游赛果、抽签或主办方安排。 */
function unsettledCaption(
  { plan }: CEETournamentNode,
  status: "pending" | "undrawn" | "ready",
  pairing: CEETournamentStageView["pairing"],
  now: number
) {
  const wait =
    status === "undrawn" && pairing === "manual"
      ? PLACING_WAIT
      : TOURNAMENT_MATCH_STATUS_TEXT[status];
  if (!plan) return wait;
  const time = formatPlanned(now > plan.startAt ? "原定" : "预定", plan.startAt, now);
  return `${time} · ${status === "undrawn" ? wait : "对阵待定"}`;
}

/** 赛程里的一场；只有生成了正式对局才有 `match`，预排仍按场次展示席位来源。 */
export function nodeMatchup(
  node: CEETournamentNode,
  match: CEETournamentMatchEntry | undefined,
  stage: Pick<CEETournamentStageView, "format" | "pairing" | "nodes" | "seats">,
  stages: readonly Pick<CEETournamentStageView, "id" | "name">[],
  entrants: TournamentEntrants,
  now: number
): Matchup {
  if (match) return matchup(match, entrants, now, node.up);
  const status = node.status === "undrawn" || node.status === "ready" ? node.status : "pending";
  const activeNodes = stage.nodes.filter(
    ({ status: nodeStatus }) => nodeStatus !== "bye" && nodeStatus !== "skipped"
  );
  const singleMatch = activeNodes.length === 1 && node.slots.length === stage.seats.length;
  const used = new Set(node.slots.flatMap(({ entrantId }) => (entrantId ? [entrantId] : [])));
  const freeSeats = singleMatch
    ? stage.seats
        .map((seat, index) => ({ seat, index }))
        .filter(({ seat }) => !seat.entrantId || !used.has(seat.entrantId))
    : [];
  let seatCursor = 0;
  return {
    status,
    rows: node.slots.map((slot) => {
      const fallback =
        singleMatch && !slot.entrantId && !slot.source ? freeSeats[seatCursor++] : undefined;
      return unplacedSlotRow(slot, fallback, node, stage, stages, entrants, singleMatch);
    }),
    cut: node.slots.length > 2 && node.up > 0 ? node.up : null,
    bestOf: node.bestOf,
    game: null,
    caption: unsettledCaption(node, status, stage.pairing, now),
    step: null,
    special: false,
    awarded: false,
  };
}
/** 整张卡、整行是一个按钮，读屏只念这一句：看得到的都写进来。 */
export function matchupLabel(
  title: string,
  { rows, caption, special }: Pick<Matchup, "rows" | "caption" | "special">
): string {
  const sides = rows.map(({ name, score, overtime, wins, extra, verdict, won, sub }) =>
    [
      name,
      sub ? `替补 ${sub}` : null,
      verdict ?? score,
      overtime === null || verdict ? null : `加时 ${overtime}`,
      extra === null ? null : `加赛 ${extra}`,
      wins === null ? null : `已赢 ${wins} 局`,
      won && rows.length === 2 && verdict === null ? "获胜" : null,
    ]
      .filter((part) => part !== null)
      .join(" ")
  );
  const parts = [...sides, caption, special ? "另有规定" : null];
  return `${title}：${parts.filter(Boolean).join("，")}`;
}
/** 裁定的赛果写成一句：判谁胜，或按裁定的名次结束，再接上原因。 */
export function awardText({ rows }: Pick<Matchup, "rows">, note: string | null): string {
  const verdict =
    rows.length === 2 ? `判「${rows.find(({ won }) => won)?.name}」胜` : "按裁定的名次结束";
  return note ? `${verdict}：${note}` : `${verdict}，由主办方裁定`;
}
/** 单独看一场对局：`up` 是前几名算胜，表演赛只有第一名。 */
export function matchup(
  match: CEETournamentMatchEntry,
  entrants: TournamentEntrants,
  now: number,
  up = 1
): Matchup {
  const { live, bestOf, status, entrantIds, overrides } = match;
  const game = live && bestOf > 1 ? live.game : null;
  const places = placesOf(match);
  const line = entrantIds.length > 2 && up > 0 ? up : null;
  return {
    status,
    rows: ordered(playedRows(match, entrants, up), places),
    cut: line && places ? cutAfter(places, line) : line,
    bestOf,
    game,
    caption: captionOf(match, now),
    step: status === "live" && live ? stepText(live) : null,
    special: Object.keys(overrides).length > 0,
    awarded: match.result?.reason === "awarded",
  };
}
/** 大厅卡片上正在打的那一场：那里没有名单可查，名字随比分一起来，编号只用来分清各方。 */
export function playingMatchup(
  playing: CEETournamentPlaying
): Pick<Matchup, "rows" | "bestOf" | "game" | "step"> {
  const { names, scores, extra, ranks, wins, bestOf, game } = playing;
  const series = bestOf > 1;
  const overtime = names.length === 2 ? extra : null;
  return {
    rows: ordered(
      names.map((name, index) => ({
        ...BLANK,
        entrantId: String(index),
        name,
        score: scores[index]! + (overtime?.[index] ?? 0),
        overtime: overtime?.[index] ?? null,
        wins: series ? wins[index]! : null,
        extra: overtime ? null : (extra?.[index] ?? null),
      })),
      ranks
    ),
    bestOf,
    game: series ? game : null,
    step: stepText(playing),
  };
}
