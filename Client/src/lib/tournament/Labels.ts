import type {
  CEETournamentChronicle,
  CEETournamentDuty,
  CEETournamentEntrantStatus,
  CEETournamentEntry,
  CEETournamentFormat,
  CEETournamentInviteOffer,
  CEETournamentListEntry,
  CEETournamentMatchEntry,
  CEETournamentNode,
  CEETournamentPhase,
  CEETournamentRegistrationMode,
  CEETournamentSelfView,
  CEETournamentSlot,
  CEETournamentStage,
  CEETournamentStageView,
  CEETournamentView,
  CEETournamentVisibility,
} from "@bakagame/shared";
import {
  CEE_TOURNAMENT_STAFF,
  ceeTournamentStageSize,
  GAME_ROUTES,
  hasCEETournamentDuels,
  hasCEETournamentThirdPlace,
} from "@bakagame/shared/values";
import { siteOrigin } from "@/lib/SiteOrigin";
import { INVITE_PARAM } from "./Enroll";

// ==================== 赛事页的地址与叫法 ====================
// 服务端只给编号与枚举，玩家看到的叫法都在这里；场次与轮次的内部编号从不出现在界面上。

/** 赛事页的页签，首个即缺省页，不写进地址；`manage` 只有能管理的人看得到。 */
export const TOURNAMENT_TABS = [
  "home",
  "bracket",
  "watch",
  "stats",
  "predictions",
  "standings",
  "manage",
] as const;
export type TournamentTab = (typeof TOURNAMENT_TABS)[number];
export const TOURNAMENT_TAB_TEXT: Record<TournamentTab, string> = {
  home: "主页",
  bracket: "对阵图",
  watch: "观战",
  stats: "数据",
  predictions: "立刻捡钱",
  standings: "成绩排名",
  manage: "管理",
};
/** 往届赛事只有抄来的记录：没有直播、数据与预测，没决出名次的也没有排名。 */
const chronicleTabs = ({ places }: CEETournamentChronicle): readonly TournamentTab[] => [
  "home",
  "bracket",
  ...(places.length ? (["standings"] as const) : []),
  "manage",
];
/** 看的人能打开哪几页：看不到赛况的只有主页，管理页只给能管理的人。 */
export const tournamentTabs = (
  { open, chronicle }: Pick<CEETournamentView, "open" | "chronicle">,
  self: Pick<CEETournamentSelfView, "manage"> | null
): readonly TournamentTab[] =>
  open
    ? (chronicle ? chronicleTabs(chronicle) : TOURNAMENT_TABS).filter(
        (tab) => tab !== "manage" || self?.manage
      )
    : ["home"];
/** 管理页里的几块，首个即缺省。 */
export const TOURNAMENT_MANAGE_PARTS = [
  "format",
  "rules",
  "people",
  "matches",
  "predictions",
  "stars",
  "info",
] as const;
export type TournamentManagePart = (typeof TOURNAMENT_MANAGE_PARTS)[number];
export const TOURNAMENT_MANAGE_TEXT: Record<TournamentManagePart, string> = {
  format: "赛制",
  rules: "规则",
  people: "人员",
  matches: "对局",
  predictions: "预测",
  stars: "奖项",
  info: "信息",
};

export const TOURNAMENT_LOBBY_PATH = `${GAME_ROUTES.cee.base}/tournament`;
export const tournamentPath = (tournamentId: string, tab: TournamentTab = "home") =>
  `${TOURNAMENT_LOBBY_PATH}/${tournamentId}${tab === "home" ? "" : `/${tab}`}`;
/** 是否是某个赛事页（含对阵图、观战等子页签，但不含独立对局页）。 */
export function isTournamentPagePath(pathname: string, tournamentId: string): boolean {
  const base = tournamentPath(tournamentId);
  if (pathname === base) return true;
  if (!pathname.startsWith(`${base}/`)) return false;
  const rest = pathname.slice(base.length + 1);
  return rest !== "screen" && rest !== "match" && !rest.startsWith("match/");
}
export const tournamentManagePath = (tournamentId: string, part: TournamentManagePart) =>
  `${tournamentPath(tournamentId, "manage")}/${part}`;
/** 从别处跳到赛制页时，直接展开并定位到要改的那一节。 */
export const FOCUS_PARAM = "focus";
export const SEEDS_FOCUS = `${FOCUS_PARAM}=seeds`;
export const RULES_FOCUS = `${FOCUS_PARAM}=rules`;
export const tournamentMatchPath = (tournamentId: string, matchId: string) =>
  `${tournamentPath(tournamentId)}/match/${matchId}`;
/** 对局页的地址带上它就直接打开回放，停在这一题。 */
export const REPLAY_PARAM = "replay";
export const tournamentReplayPath = (tournamentId: string, matchId: string, number: number) =>
  `${tournamentMatchPath(tournamentId, matchId)}?${REPLAY_PARAM}=${number}`;
/** 发给别人的邀请链接：主页打开就填好了邀请码。 */
export const tournamentInviteUrl = (tournamentId: string, code: string) =>
  `${siteOrigin()}${tournamentPath(tournamentId)}?${INVITE_PARAM}=${code}`;
/** 观战页签，直接打开某一场。 */
export const tournamentWatchPath = (tournamentId: string, matchId: string) =>
  `${tournamentPath(tournamentId, "watch")}?match=${matchId}`;
/** 直播画面：整屏、没有对局操作，拿去投屏或采集。 */
export const tournamentStudioPath = (id: string) => tournamentPath(id) + "/screen";
export const tournamentScreenPath = (tournamentId: string, matchId: string) =>
  `${tournamentMatchPath(tournamentId, matchId)}/screen`;

// ---------- 状态与身份 ----------

export const TOURNAMENT_PHASE_TEXT: Record<CEETournamentPhase, string> = {
  upcoming: "未开始",
  running: "进行中",
  finished: "已结束",
};
export const TOURNAMENT_DUTY_TEXT: Record<CEETournamentDuty, string> = {
  owner: "主办方",
  admin: "管理员",
  referee: "裁判",
  director: "导播",
  player: "选手",
  substitute: "替补",
  applicant: "报名待审核",
};
/** 一个邀请码给什么身份、进哪支队伍。 */
export function grantText(
  { player, staff }: Pick<CEETournamentInviteOffer, "player" | "staff">,
  team: string | null
): string {
  const roles = [
    ...(player ? [TOURNAMENT_DUTY_TEXT.player] : []),
    ...CEE_TOURNAMENT_STAFF.filter((role) => staff.includes(role)).map(
      (role) => TOURNAMENT_DUTY_TEXT[role]
    ),
  ].join("、");
  return team ? `${roles} · ${team}` : roles;
}
export const TOURNAMENT_REGISTRATION_TEXT: Record<CEETournamentRegistrationMode, string> = {
  open: "公开报名",
  invite: "仅限邀请",
  closed: "不收报名",
};
export const TOURNAMENT_VISIBILITY_TEXT: Record<CEETournamentVisibility, string> = {
  public: "公开",
  link: "凭链接观看",
  members: "仅成员可看",
};
/** 赛程里的一场走到哪了：已经排了对局的照对局的状态，还没排的分在等什么。 */
export type TournamentMatchStatus =
  CEETournamentMatchEntry["status"] | "pending" | "undrawn" | "ready";
export const TOURNAMENT_MATCH_STATUS_TEXT: Record<TournamentMatchStatus, string> = {
  pending: "时间待定",
  undrawn: "等待抽签",
  ready: "时间待定",
  waiting: "未开始",
  live: "正在打",
  done: "已打完",
  expired: "等待裁定",
};
/** 管理页只有一处不同：两边都齐了还没定时间的，是主办方该去做的事。 */
export const TOURNAMENT_MANAGE_STATUS_TEXT: Record<TournamentMatchStatus, string> = {
  ...TOURNAMENT_MATCH_STATUS_TEXT,
  ready: "待安排",
};
export const TOURNAMENT_ENTRANT_STATUS_TEXT: Record<CEETournamentEntrantStatus, string> = {
  waiting: "等待中",
  playing: "作答中",
  done: "已答完",
  solved: "猜中",
  missed: "没猜中",
};
export const TOURNAMENT_UNIT_TEXT: Record<CEETournamentStage["unit"], string> = {
  team: "队伍",
  solo: "选手",
};
export const UNIT_OPTIONS = (["team", "solo"] as const).map((value) => ({
  value,
  label: TOURNAMENT_UNIT_TEXT[value],
}));

// ---------- 赛制 ----------

export const TOURNAMENT_FORMAT_TEXT: Record<CEETournamentFormat["kind"], string> = {
  single: "单败淘汰",
  double: "双败淘汰",
  swiss: "瑞士轮",
  league: "循环赛",
  split: "分组",
};
/** 大厅卡片上的短写：阶段多时一行放得下。 */
export const TOURNAMENT_FORMAT_SHORT: Record<CEETournamentFormat["kind"], string> = {
  single: "单败",
  double: "双败",
  swiss: "瑞士轮",
  league: "循环",
  split: "分组",
};
/** 几方一场；分组不比赛，没有这一项。 */
export const heatText = (size: number) => (size > 2 ? `${size} 方混战` : "一对一");

/** 一场怎么分胜负：一对一写几局，混战写前几名算胜。 */
export function heatNote(node: Pick<CEETournamentNode, "slots" | "up" | "bestOf"> | undefined) {
  if (!node) return "";
  if (node.slots.length <= 2) return `BO${node.bestOf}`;
  return node.up ? `前 ${node.up} 名胜` : "";
}

/** 名次写成区间：前 2 名、第 3–4 名、第 1、3 名。 */
export function ranksText(ranks: readonly number[]): string {
  const runs: Array<[from: number, to: number]> = [];
  for (const rank of [...ranks].sort((left, right) => left - right)) {
    const last = runs.at(-1);
    if (last?.[1] === rank - 1) last[1] = rank;
    else runs.push([rank, rank]);
  }
  const [first] = runs;
  if (runs.length === 1 && first![0] === 1 && first![1] > 1) return `前 ${first![1]} 名`;
  return `第 ${runs.map(([from, to]) => rankText(from, to)).join("、")} 名`;
}
export const recordText = ([wins, losses]: readonly [number, number]) => `${wins} 胜 ${losses} 负`;
/** 名次；并列或还没定的写成区间。 */
export const rankText = (from: number, to: number) => (from === to ? `${from}` : `${from}–${to}`);

/** 名字后面接一句话：以字母或数字收尾的名字空一格，读得清楚些。 */
export const afterName = (name: string, text: string) =>
  /\w$/.test(name) ? `${name} ${text}` : name + text;

/** 这个阶段的人从哪来。 */
export function entryText(
  entry: CEETournamentEntry,
  stages: readonly Pick<CEETournamentStage, "id" | "name">[]
): string {
  if (entry.kind === "seeds") return `直接参赛 ${entry.count} 方`;
  const source = stages.find(({ id }) => id === entry.stageId);
  return afterName(source?.name ?? "已删除的阶段", ranksText(entry.ranks));
}

/** 开局先有几分的来源各写一句；都从零开始时为空。 */
export function headStartTexts(
  entries: readonly CEETournamentEntry[],
  stages: readonly Pick<CEETournamentStage, "id" | "name">[]
): string[] {
  return entries.flatMap((entry) => {
    if (!entry.headStart) return [];
    const who = entry.kind === "seeds" ? "直接参赛的" : entryText(entry, stages);
    return [`${who}每局开局先有 ${entry.headStart} 分`];
  });
}

/** 这个阶段的第几名去哪个阶段；没人接走的名次不在内，被好几个阶段接走时都写上。 */
export function stageExits(
  stageId: string,
  stages: readonly Pick<CEETournamentStage, "id" | "name" | "entries">[]
): Map<number, string> {
  const exits = new Map<number, string>();
  for (const { name, entries } of stages)
    for (const entry of entries)
      if (entry.kind === "ranks" && entry.stageId === stageId)
        for (const rank of entry.ranks) {
          const known = exits.get(rank);
          exits.set(rank, known && known !== name ? `${known}、${name}` : name);
        }
  return exits;
}
/**
 * 这个阶段打完是不是有人继续、有人到此为止。瑞士轮据此写「晋级」「淘汰」：
 * 后面没有阶段、或下一个阶段把人全收下时，打满胜场与负场的去处一样，只写战绩。
 */
export function stageParts(
  stage: Pick<CEETournamentStage, "id" | "entries">,
  stages: readonly Pick<CEETournamentStage, "id" | "name" | "entries">[]
): boolean {
  const going = stageExits(stage.id, stages).size;
  return going > 0 && going < ceeTournamentStageSize(stage);
}
/** 分组阶段各组叫什么：整组去了同一个阶段就用那个阶段的名字，否则写第几组。 */
export function groupTitles(
  stageId: string,
  sizes: readonly number[],
  stages: readonly Pick<CEETournamentStage, "id" | "name" | "entries">[]
): string[] {
  const exits = stageExits(stageId, stages);
  let last = 0;
  return sizes.map((size, index) => {
    const names = new Set(range(last + 1, (last += size)).map((rank) => exits.get(rank)));
    const [name] = names;
    return names.size === 1 && name ? name : `第 ${index + 1} 组`;
  });
}

type Knockout = Extract<CEETournamentFormat, { kind: "single" | "double" }>;
function knockoutFacts(format: Knockout, entrants: number): string[] {
  const { size, keep, until, bestOf, finalBestOf } = format;
  const goal = until > 1 ? [`决出 ${until} 强`] : [];
  if (size > 2) {
    const duels = bestOf > 1 && hasCEETournamentDuels(format, entrants);
    return [`每场 ${size} 方留 ${keep} 方`, ...(duels ? [`只有两方时 BO${bestOf}`] : []), ...goal];
  }
  const resets = format.kind === "double" && until === 1 && format.resetFinal;
  return [
    `BO${bestOf}`,
    ...goal,
    ...(until === 1 && finalBestOf !== bestOf ? [`决赛 BO${finalBestOf}`] : []),
    ...(resets ? ["败者组冠军要赢两次"] : []),
    ...(hasCEETournamentThirdPlace(format, entrants) ? ["有季军赛"] : []),
  ];
}
/** 一对一循环赛只抽一次，抽的是签位；签位定了，各轮谁碰谁就跟着定了。 */
export const drawsPlaces = ({ format }: Pick<CEETournamentStage, "format">): boolean =>
  format.kind === "league" && format.size === 2;
const LEGS_TEXT: Record<number, string> = { 1: "单循环", 2: "双循环" };

/** 循环赛每场各得几分，加起来就是积分榜上的「积分」：一对一写胜负各几分，混战写前几名得几分。 */
export function leaguePointsText(points: readonly number[]): string {
  if (points.length === 2) return `胜 ${points[0]} 分，负 ${points[1]} 分`;
  const scoring = points.findLastIndex((value) => value > 0) + 1;
  if (!scoring) return "每一名都得 0 分";
  const scores = `${ranksText(range(1, scoring))}得 ${points.slice(0, scoring).join("、")} 分`;
  return scoring < points.length ? `${scores}，其余 0 分` : scores;
}

/** 一个阶段怎么比，拆成几句短话；`parting` 见 {@link stageParts}。 */
export function stageFacts({
  format,
  pairing,
  entries,
  parting,
}: Pick<CEETournamentStage, "format" | "pairing" | "entries"> & { parting: boolean }) {
  const drawn = {
    seeded: [],
    draw: [drawsPlaces({ format }) ? "抽签位" : "每轮抽签"],
    manual: ["对阵由主办方排"],
  }[pairing];
  switch (format.kind) {
    case "single":
    case "double":
      return [...knockoutFacts(format, ceeTournamentStageSize({ entries })), ...drawn];
    case "swiss": {
      const { size, up, down, wins, losses, bestOf, deciderBestOf } = format;
      const heat =
        size > 2
          ? [`每场 ${size} 方，${ranksText(range(1, up))}记胜、后 ${down} 名记负`]
          : [`BO${bestOf}`, ...(deciderBestOf === bestOf ? [] : [`定去留 BO${deciderBestOf}`])];
      const goal = parting
        ? [`${wins} 胜晋级`, `${losses} 负淘汰`]
        : [`打满 ${wins} 胜或 ${losses} 负`];
      return [...goal, ...heat, ...drawn];
    }
    case "league": {
      const { size, legs, bestOf, points } = format;
      const scores = leaguePointsText(points);
      return size > 2
        ? [`打 ${legs} 轮，每轮 ${size} 方一场`, scores, ...drawn]
        : [LEGS_TEXT[legs] ?? `每两方打 ${legs} 场`, `BO${bestOf}`, scores, ...drawn];
    }
    case "split":
      return [
        `分成 ${format.groups} 组`,
        { seeded: "按种子蛇形", draw: "抽签", manual: "主办方分组" }[pairing],
      ];
  }
}
export const range = (from: number, to: number): number[] =>
  Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => from + index);

/** 地方窄时一个阶段怎么比：大厅卡片与赛制图的小卡片都这样写。 */
export const outlineText = ({
  kind,
  size,
}: Pick<CEETournamentListEntry["outline"][number], "kind" | "size">) =>
  `${TOURNAMENT_FORMAT_SHORT[kind]}${size > 2 ? "混战" : ""}`;

// ---------- 轮次与场次 ----------

/** 单败从第几强开始叫「决赛」「半决赛」；再早的写第几轮。 */
const KNOCKOUT_TITLES: Record<number, string> = { 1: "决赛", 2: "半决赛", 4: "四分之一决赛" };

type Round = Pick<CEETournamentNode, "lane" | "round">;
type Bracket = { format: CEETournamentFormat; nodes: readonly Round[] };

/** 单败的一轮；一对一从四分之一决赛起有专门的名字。 */
function knockoutTitle(round: number, last: number, { format, nodes }: Bracket): string {
  const plain = `第 ${round} 轮`;
  if (format.kind !== "single" || format.size > 2 || format.until > 1) return plain;
  // 抽签的决赛另有自己的一栏，按种子排的就是最后一轮。
  const ahead = last - round + Number(nodes.some(({ lane }) => lane === "final"));
  return KNOCKOUT_TITLES[2 ** ahead] ?? plain;
}
/** 这一轮叫什么，不带第几场。 */
export function roundTitle({ lane, round }: Round, stage: Bracket): string {
  const { format, nodes } = stage;
  const double = format.kind === "double";
  const crowning = (double || format.kind === "single") && format.until === 1;
  const last = Math.max(...nodes.filter((node) => node.lane === lane).map((node) => node.round));
  const deciding = crowning && last > 1 && round === last;
  switch (lane) {
    case "upper":
      if (!double) return knockoutTitle(round, last, stage);
      return deciding ? "胜者组决赛" : `胜者组第 ${round} 轮`;
    case "lower":
      return deciding ? "败者组决赛" : `败者组第 ${round} 轮`;
    case "final":
      if (round > 1) return "重置决赛";
      if (!crowning) return "定名次";
      return double ? "总决赛" : "决赛";
    case "third":
      return "季军赛";
    default:
      return `第 ${round} 轮`;
  }
}
/** 这一场叫什么：同一轮有好几场时带上第几场。 */
export function nodeTitle(
  node: Pick<CEETournamentNode, "id" | "lane" | "round">,
  stage: Pick<CEETournamentStageView, "format" | "nodes">
): string {
  const siblings = stage.nodes.filter(
    (other) => other.lane === node.lane && other.round === node.round && other.status !== "bye"
  );
  const title = roundTitle(node, stage);
  const index = siblings.findIndex((other) => other.id === node.id);
  return siblings.length > 1 && index >= 0 ? `${title}第 ${index + 1} 场` : title;
}
/** 一次定下来的是哪一段对阵：分组、签位，或者第几轮。 */
function pairingRound(key: string, stage: Pick<CEETournamentStageView, "format">): string {
  const round = `第 ${key.slice(1)} 轮`;
  switch (key[0]) {
    case "p":
      return "分组";
    case "l":
      return `败者组${round}`;
    case "u":
      return stage.format.kind === "double" ? `胜者组${round}` : round;
    case "g":
      return drawsPlaces(stage) ? "签位" : round;
    default:
      return round;
  }
}
/** 抽签的轮次键叫什么。 */
export const drawTitle = (key: string, stage: Pick<CEETournamentStageView, "format">): string =>
  `${pairingRound(key, stage)}抽签`;
/** 主办方自己排的一轮叫什么。 */
export function placingTitle(key: string, stage: Pick<CEETournamentStageView, "format">): string {
  const round = pairingRound(key, stage);
  return round.endsWith("轮") ? `${round}对阵` : round;
}
/** 主办方自己排对阵的阶段，还没排到这一轮时，赛程上写的话。 */
export const PLACING_WAIT = "等主办方排对阵";
/** 席位还没定下是谁时，说明它从哪里来。 */
export function slotText(
  source: CEETournamentSlot["source"],
  stage: Pick<CEETournamentStageView, "format" | "nodes" | "seats">,
  stages: readonly Pick<CEETournamentStage, "id" | "name">[]
): string {
  if (!source) return "待定";
  if ("seed" in source) {
    const from = stage.seats[source.seed]?.from;
    const origin = from && stages.find(({ id }) => id === from.stageId);
    return origin ? afterName(origin.name, `第 ${from.rank} 名`) : `${source.seed + 1} 号种子`;
  }
  const node = stage.nodes.find(({ id }) => id === source.node);
  if (!node) return "待定";
  return `${nodeTitle(node, stage)}${source.rank === 1 ? "胜者" : "败者"}`;
}
