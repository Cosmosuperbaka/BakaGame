// ==================== 赛事：内存里的运行状态 ====================
// 记录与对局以内存为准，改完按次序落库；在场、倒计时与合议只在内存里，重启后由重连重建。
import type { CEECharacterSummary } from "../../shared/CEE";
import type { CEETournamentMotionEnd, CEETournamentRuling } from "../../shared/CEETournament";
import {
  ceeTournamentEntrantsOf,
  ceeTournamentLineupOf,
  ceeTournamentLineupProblem,
  requireCEETournamentMatch,
} from "../../domain/tournament/CEETournamentArrangement";
import type { CEETournamentRandom } from "../../domain/tournament/CEETournamentDraws";
import type {
  CEETournamentEvent,
  CEETournamentFranchise,
} from "../../domain/tournament/CEETournamentEvents";
import {
  ceeTournamentActiveSeats,
  isCEETournamentBenched,
  type CEETournamentPlay,
} from "../../domain/tournament/CEETournamentPlay";
import { ceeTournamentPlayProblem } from "../../domain/tournament/CEETournamentPlayFlow";
import {
  ceeTournamentDrainAt,
  ceeTournamentRulesOf,
  ceeTournamentStageOf,
  type CEETournamentMatchRecord,
  type CEETournamentMemberRecord,
  type CEETournamentRecord,
} from "../../domain/tournament/CEETournamentRecord";
import {
  readCEETournamentTally,
  type CEETournamentEarlier,
  type CEETournamentTalliedStats,
} from "../../domain/tournament/CEETournamentTally";
import type { CEETournamentWallet } from "../../domain/tournament/CEETournamentWallets";
import { AppError } from "../../domain/Errors";
import type { CEEDataProvider } from "../../infrastructure/CEEData";
import type { EventLogger } from "../../infrastructure/EventLogger";
import { ceeTournamentCrewOf } from "./CEETournamentAccess";
import type { CEETournamentChatEntry } from "./CEETournamentChat";
import type { CEETournamentJournal } from "./CEETournamentJournal";
import { CEETournamentOfficials } from "./CEETournamentOfficials";
import type { CEETournamentPresence } from "./CEETournamentPresence";
import type { CEETournamentPracticeRoom } from "./CEETournamentPracticeRoom";
import {
  publishedStatsOf,
  withCEETournamentRating11,
  type CEETournamentRatings,
} from "./CEETournamentRatings";
import type { CEETournamentStore } from "./CEETournamentStore";

/** 断线后等这么久才算离场：刷新页面、切换网络不该打断全场，也不该让合议少一票。 */
export const CEE_TOURNAMENT_GRACE_MS = 5_000;

/** 一项等其他在场裁判同意的裁决。 */
export interface CEETournamentMotion {
  readonly id: string;
  readonly ruling: CEETournamentRuling;
  /** 裁判出题时选的角色，给表态的裁判看；别的裁决为 null。 */
  readonly pick: CEECharacterSummary | null;
  readonly authorId: string;
  readonly approved: ReadonlySet<string>;
  readonly expiresAt: number;
  /** 没通过的原因、谁反对或撤回的，以及作废的时刻；还在等表态为 null。 */
  readonly ended: {
    readonly reason: CEETournamentMotionEnd;
    readonly by: string | null;
    readonly at: number;
  } | null;
}
export type CEETournamentWindow = "before" | "open" | "draining" | "closed";
export interface CEETournamentMatchRuntime {
  readonly officials: CEETournamentOfficials;
  /** 聊天只随在场视图推送，不写入赛事实录和回放。 */
  chat: CEETournamentChatEntry[];
  /** 还没开过题、或已经收起来时为 null。 */
  play: CEETournamentPlay | null;
  /** 正在从库里读这一场的日志。 */
  loading: Promise<void> | null;
  /** 日志读不懂：不能接着打，只能由管理员裁定赛果。 */
  broken: boolean;
  /** 已经发生的事件数，也是下一条事件的序号。 */
  seq: number;
  /** 正在抽题：挡住重复点击，抽完要重新核对一遍能不能开。 */
  picking: boolean;
  /** 重启时题还没答完：要先补一条暂停，把停机的时间摘出去，之后才能接着推进。 */
  interrupted: boolean;
  /** 重启后作品系列要重新推算：没算好就继续的话，选手猜了只能干等，时间却照走。 */
  preparing: boolean;
  /** 上次推进出了意外，到这个时刻再试。 */
  retryAt: number;
  /** 下次要醒来的时刻，局面一变就重算；没有要等的事为 null。 */
  wakeAt: number | null;
  /** 正在倒数，数到 `at` 就继续；`by` 与 `waived` 到时写进事件。 */
  resume: Pick<Extract<CEETournamentEvent, { type: "resumed" }>, "at" | "by" | "waived"> | null;
  autoStartAt: number | null;
  /** 本来在场、现在断开的成员，以及断开的时刻。没来过的人不在内：不能让比赛一直等他。 */
  readonly missing: Map<string, number>;
  motion: CEETournamentMotion | null;
  /** 上次推送时所处的开放时段，与赛事页上显示的状态和比分；变了才去推整张赛事页。 */
  window: CEETournamentWindow | null;
  summary: string;
}
export interface CEETournamentRuntime {
  /** 仅练习房有，永远不进入赛事记录。 */
  readonly practice?: CEETournamentPracticeRoom;
  record: CEETournamentRecord;
  /** 没打完的、与有人正在看的对局；打完又没人看的会移出去，再打开时重读。 */
  readonly matches: Map<string, CEETournamentMatchRuntime>;
  /** 打完的各场数据，键是对局编号；第一次有赛果时定下来，之后改判也不变。 */
  readonly stats: Map<string, CEETournamentTalliedStats>;
  readonly rating11?: CEETournamentRatings;
  /** 「立刻捡钱」里各人的钱包，键是账号编号。 */
  readonly wallets: Map<string, CEETournamentWallet>;
  /** 记录刚改过：名单、规则与赛果会影响别的对局，下次推送要全部推一遍。 */
  stale: boolean;
  /** 库里是不是已经记成完成：启动时只读没完成的，翻页只翻已完成的，时间走到了就要补存一次。 */
  archived: boolean;
  /** 自动抽签下一次有动静的时刻；没有为 null。 */
  drawAt: number | null;
  /** 最近一次有人用到它的时刻；已经结束又没人看的赛事隔一阵再移出内存。 */
  usedAt: number;
}

/** 接下来要发生的一件事。 */
export interface CEETournamentDue {
  readonly at: number;
  readonly run: () => void;
}
/** 赛事各模块共用的依赖。最后三个函数由 `CEETournamentEngine` 提供。 */
export interface CEETournamentContext {
  readonly store: CEETournamentStore;
  readonly journal: CEETournamentJournal;
  readonly data: CEEDataProvider;
  /** 角色属于哪个作品系列；算不出来为 null。 */
  readonly franchiseOf: (characterId: number) => Promise<CEETournamentFranchise | null>;
  readonly presence: CEETournamentPresence;
  readonly runtimes: Map<string, CEETournamentRuntime>;
  readonly logger: Pick<EventLogger, "warn" | "error"> | undefined;
  readonly now: () => number;
  readonly random: () => number;
  /** 抽签用的随机数：0 到 n-1 的均匀整数，线上用加密随机源。 */
  readonly draw: CEETournamentRandom;
  /** 停机开始后不再推进：断开不算掉线，到点的事都留给重启后处理。 */
  stopping: boolean;
  /** 换上新记录并排队落库；赛程对不上时抛错，什么都不改。 */
  replace(runtime: CEETournamentRuntime, record: CEETournamentRecord): void;
  /** 一场对局有变化：重新推送，并重排唤醒时刻。 */
  changed(runtime: CEETournamentRuntime, matchId: string): void;
  /** 把这一场到点的事先做完。 */
  advance(runtime: CEETournamentRuntime, matchId: string): void;
}

/** 推进与回放仅依赖对局日志。练习房提供自己的内存日志，拿不到赛事写入队列。 */
export type CEETournamentMatchContext = Omit<CEETournamentContext, "store" | "journal" | "draw"> & {
  readonly store: Pick<CEETournamentStore, "events">;
  readonly journal: Pick<CEETournamentJournal, "append" | "saveStats" | "settled">;
};

export function requireCEETournamentRunning({
  stopping,
}: Pick<CEETournamentContext, "stopping">): void {
  if (stopping) throw new AppError("TOURNAMENT_UNAVAILABLE", "服务正在重启，请稍后再试");
}

/** 等数据库的这段时间里赛事可能已经删了，练习房也可能已经重开。 */
export function requireCEETournamentCurrent(
  ctx: Pick<CEETournamentContext, "runtimes">,
  runtime: CEETournamentRuntime
): void {
  if (ctx.runtimes.get(runtime.record.id) === runtime) return;
  if (runtime.practice) throw new AppError("MATCH_CHANGED", "训练房已经关闭或从头再来");
  throw new AppError("TOURNAMENT_NOT_FOUND", "这个赛事已经删除");
}

/** 写入前还要确认服务没有开始停机。 */
export function requireCEETournamentAlive(
  ctx: Pick<CEETournamentContext, "runtimes" | "stopping">,
  runtime: CEETournamentRuntime
): void {
  requireCEETournamentCurrent(ctx, runtime);
  requireCEETournamentRunning(ctx);
}

export function ceeTournamentMatchState(
  { matches }: CEETournamentRuntime,
  matchId: string
): CEETournamentMatchRuntime {
  const known = matches.get(matchId);
  if (known) return known;
  const state: CEETournamentMatchRuntime = {
    officials: new CEETournamentOfficials(),
    chat: [],
    play: null,
    loading: null,
    broken: false,
    seq: 0,
    picking: false,
    interrupted: false,
    preparing: false,
    retryAt: 0,
    wakeAt: null,
    resume: null,
    autoStartAt: null,
    missing: new Map(),
    motion: null,
    window: null,
    summary: "",
  };
  matches.set(matchId, state);
  return state;
}

// ---------- 选手数据 ----------

/** 算进赛事数据的各场，次序同对局列表；表演赛不算。 */
export const countedCEETournamentStats = (
  runtime: CEETournamentRuntime,
  stats = publishedStatsOf(runtime)
): CEETournamentTalliedStats[] =>
  runtime.record.matches.flatMap(({ id, draft }) =>
    draft.contest.mode === "node" ? (stats.get(id) ?? []) : []
  );
/** 一场对局到上一题为止的数据：打完的是定下来的那一份，没打完的现算；一题都没结算过为 null。 */
export function ceeTournamentStatsOf(
  runtime: CEETournamentRuntime,
  match: CEETournamentMatchRecord,
  play: CEETournamentPlay | null
): CEETournamentTalliedStats | null {
  const known = publishedStatsOf(runtime).get(match.id);
  if (known) return known;
  const raw = ceeTournamentOriginalStatsOf(runtime, match, play);
  return raw && play && runtime.rating11 && runtime.rating11.window.until === undefined
    ? withCEETournamentRating11(raw, play)
    : raw;
}

/** 唯一可落库的统计，给未切换的赛事与历史已决预测保留原口径。 */
export function ceeTournamentOriginalStatsOf(
  runtime: CEETournamentRuntime,
  { id, draft }: CEETournamentMatchRecord,
  play: CEETournamentPlay | null
): CEETournamentTalliedStats | null {
  const settled = runtime.stats.get(id);
  if (settled || !play || play.tally.length === 0) return settled ?? null;
  const entrants = new Map(play.frozen.seats.map((seat) => [seat.memberId, seat.entrantId]));
  return readCEETournamentTally(
    id,
    play.tally,
    (seatId) => entrants.get(seatId)!,
    earlierStats(runtime, draft)
  );
}
/** 赛事里此前打完的各场，按是不是与这一场同一阶段分开；表演赛不和它们比。 */
function earlierStats(
  { record, stats }: CEETournamentRuntime,
  draft: CEETournamentMatchRecord["draft"]
): CEETournamentEarlier {
  const same: CEETournamentTalliedStats[] = [];
  const rest: CEETournamentTalliedStats[] = [];
  if (draft.contest.mode !== "node") return { same, rest };
  const stage = ceeTournamentStageOf(record, draft);
  for (const other of record.matches) {
    const played = other.draft.contest.mode === "node" ? stats.get(other.id) : undefined;
    if (played) (ceeTournamentStageOf(record, other.draft) === stage ? same : rest).push(played);
  }
  return { same, rest };
}

/** 一场对局此刻的全貌：安排、运行状态与到场的人。 */
export interface CEETournamentScene {
  /** 本场工作人员的临时名单；不能用于写入。 */
  readonly roster: CEETournamentRecord;
  readonly refereeAttendance: {
    readonly present: ReadonlySet<string>;
    readonly away: ReadonlyMap<string, number>;
  };
  readonly practice: CEETournamentPracticeRoom | null;
  readonly record: CEETournamentRecord;
  readonly match: CEETournamentMatchRecord;
  readonly state: CEETournamentMatchRuntime;
  /** 到场的成员编号。 */
  readonly online: ReadonlySet<string>;
  readonly now: number;
}
export function ceeTournamentSceneOf(
  { presence, now }: Pick<CEETournamentContext, "presence" | "now">,
  runtime: CEETournamentRuntime,
  matchId: string
): CEETournamentScene {
  const { record } = runtime;
  const match = requireCEETournamentMatch(record, matchId);
  const state = ceeTournamentMatchState(runtime, matchId);
  const practice = runtime.practice ?? null;
  const roster = practice ? record : state.officials.roster(record);
  const online = presence.membersIn(roster, match, practice);
  return {
    roster,
    refereeAttendance: practice
      ? { present: online, away: state.missing }
      : state.officials.attendance(roster, online, state.missing),
    record,
    match,
    state,
    practice,
    online,
    now: now(),
  };
}

/** 对局此刻处在开放时间的哪一段；到点时还在答的题最多再等一段收尾时间。 */
export function ceeTournamentWindowOf(
  match: CEETournamentMatchRecord,
  play: CEETournamentPlay | null,
  now: number
): CEETournamentWindow {
  const { startAt, endAt } = match.draft;
  if (match.result) return "closed";
  if (now < startAt) return "before";
  if (now < endAt) return "open";
  const answering = play?.question?.phase === "guessing";
  return answering && now < ceeTournamentDrainAt(match) ? "draining" : "closed";
}

// ---------- 等谁 ----------

/** 约好没有导播就暂停的对局，此刻一个导播都不在。 */
export const lacksCEETournamentDirector = ({
  roster,
  match,
  online,
}: CEETournamentScene): boolean =>
  match.crew.pauseWithoutDirector &&
  !ceeTournamentCrewOf(roster, match, "director").some(({ id }) => online.has(id));

/**
 * 比赛在等谁回来：来过又断开的人里，只算此刻真正需要的——本题还能猜的选手、下一题要上场的选手，
 * 以及一个都不剩的导播。没开掉线暂停时，只有重启后续赛才要等选手。
 */
export function ceeTournamentAbsentees(scene: CEETournamentScene): CEETournamentMemberRecord[] {
  const { record, roster, match, state } = scene;
  const { play, missing } = state;
  if (missing.size === 0) return [];
  const needed = new Set<string>();
  if (play?.pause || ceeTournamentRulesOf(record, match).flow.pauseOnDisconnect) {
    const seats =
      play?.question?.phase === "guessing"
        ? ceeTournamentActiveSeats(play)
        : ceeTournamentLineupOf(record, match)
            .filter((seat) => !play || !isCEETournamentBenched(play, seat.entrantId))
            .map((seat) => seat.memberId);
    for (const seatId of seats) needed.add(seatId);
  }
  const absent = record.members.filter(({ id }) => missing.has(id) && needed.has(id));
  if (lacksCEETournamentDirector(scene)) {
    // 练习房可以中途换身份。最后一位导播一旦坐下就已不在工作人员名单里。
    const last = scene.practice?.lastDirector;
    const directors = last ? [last] : ceeTournamentCrewOf(roster, match, "director");
    // 只需一位导播在场。此前的轮换不消耗最后一位离岗后的宽限。
    const away = directors.filter(({ id }) => missing.has(id));
    const lastAt = Math.max(...away.map(({ id }) => missing.get(id)!));
    absent.push(...away.filter(({ id }) => missing.get(id) === lastAt));
  }
  return absent;
}

/** 下一题要上场、却没有一个人在场的参赛方叫什么；都有人时为 null。 */
export function ceeTournamentEmptyEntrant(scene: CEETournamentScene): string | null {
  const { record, match, state, online } = scene;
  const seats = ceeTournamentLineupOf(record, match);
  const empty = ceeTournamentEntrantsOf(record, match).find(
    ({ id }) =>
      !(state.play && isCEETournamentBenched(state.play, id)) &&
      !seats.some((seat) => seat.entrantId === id && online.has(seat.memberId))
  );
  return empty?.name ?? null;
}

/**
 * 开题与继续之前还缺谁：有人掉线没回来、约好的导播不在，或下一题要上场的一方没有人。
 * 裁判可以决定不等；不缺人为 null。
 */
export function ceeTournamentHold(scene: CEETournamentScene): string | null {
  const names = ceeTournamentAbsentees(scene).map(({ label }) => label);
  if (names.length > 0) return `还在等${names.join("、")}回来`;
  if (lacksCEETournamentDirector(scene)) return "还没有导播在场";
  const { record, match, state } = scene;
  // 题目进行到一半时，从头就没来的人不再等一次。
  const between = state.play?.question?.phase !== "guessing";
  if (!between || !ceeTournamentRulesOf(record, match).flow.pauseOnDisconnect) return null;
  const empty = ceeTournamentEmptyEntrant(scene);
  return empty && `「${empty}」现在没有人在场`;
}

/**
 * 现在为什么不能开下一题；可以开为 null。打到一半有人离开不算在内，那由裁判决定等不等；
 * 开启掉线暂停时，第一题之前每一方都得有人到场。
 */
export function ceeTournamentStartProblem(scene: CEETournamentScene): string | null {
  const { record, match, state, now } = scene;
  const { play } = state;
  if (match.result) return "这场对局已经有了赛果";
  const window = ceeTournamentWindowOf(match, play, now);
  if (window === "before") return "还没到开赛时间";
  if (window !== "open") return "已过结束时间，请延长时间或裁定赛果";
  if (state.broken) return "对局记录读不出来，只能裁定赛果";
  if (match.frozen && !play && !scene.practice) return "对局记录还在读取，请稍后再试";
  if (state.picking) return "正在抽题";
  if (play) return ceeTournamentPlayProblem(play, "start");
  const problem = ceeTournamentLineupProblem(record, match);
  if (problem || !ceeTournamentRulesOf(record, match).flow.pauseOnDisconnect) return problem;
  const empty = ceeTournamentEmptyEntrant(scene);
  return empty && `「${empty}」还没有人到场`;
}

/** 查题期间裁判可能已被撤下，或在练习房换到选手席。 */
export function requireCEETournamentReferee(
  { roster, match }: CEETournamentScene,
  authorId: string
): void {
  if (!ceeTournamentCrewOf(roster, match, "referee").some(({ id }) => id === authorId))
    throw new AppError("FORBIDDEN", "提出裁决的人已经不是本场裁判");
}

/** 在场的裁判。刚断开的先算在内，刷新页面不该让合议少一票。 */
export const ceeTournamentPresentReferees = ({
  roster,
  match,
  refereeAttendance: { present, away },
  now,
}: CEETournamentScene): CEETournamentMemberRecord[] =>
  ceeTournamentCrewOf(roster, match, "referee").filter(({ id }) => {
    const leftAt = away.get(id);
    return present.has(id) || (leftAt !== undefined && now < leftAt + CEE_TOURNAMENT_GRACE_MS);
  });
