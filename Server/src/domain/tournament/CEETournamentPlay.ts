// ==================== 赛事：一场对局的状态 ====================
// 猜题沿用增强房的回合规则：每名出场选手占虚拟房间里一席，同队共用次数与限时。
// 这里只在题目之间加上计分、作品 BP、分局与暂停；状态怎么推进见 CEETournamentPlayFlow。
import { createDefaultCEESettings } from "../../shared/CEEDefaults";
import type { CEEPlayerStatus } from "../../shared/CEE";
import type { CEETournamentOutcome } from "../../shared/CEETournament";
import type { CEEPlayerRecord, CEERoom, CEEUnit } from "../CEEModel";
import { createCEETournamentBans, type CEETournamentBans } from "./CEETournamentBans";
import type { CEETournamentFrozen } from "./CEETournamentRecord";
import {
  ceeTournamentHeadStartsOf,
  createCEETournamentSeries,
  type CEETournamentSeries,
} from "./CEETournamentScoring";
import type { CEETournamentTally } from "./CEETournamentTally";

/** 猜测之外另记的赛事判定，按猜测编号查。 */
export interface CEETournamentMark {
  readonly entrantId: string;
  readonly franchise: string | null;
  /** 猜的是本方已锁的系列：照常消耗一次，不给线索也不计同系列分。 */
  readonly banned: boolean;
  /** 本方本题用到第几次，超时扣掉的也算。 */
  readonly attempt: number;
  /** 开题之后过了多久，暂停的时间不算。 */
  readonly elapsedMs: number;
}
export interface CEETournamentQuestion {
  readonly number: number;
  /** 是哪一局的题；换了局、还没开新题时，留着的仍是上一局的最后一题。 */
  readonly game: number;
  /** 开题时已经在加时或加赛里。 */
  readonly overtime: boolean;
  phase: "guessing" | "settled" | "voided";
  /** 答案所属的系列；查不到为 null，本题就没有同系列分。 */
  readonly franchise: string | null;
  readonly marks: Map<string, CEETournamentMark>;
  /** 本题独立锁系列，重放时以开题记录为准。 */
  readonly independentBans: boolean;
  /** 本题生效的锁。跨题模式只显示开题时的锁，避免在结算时提前报出答案系列。 */
  shownBans: CEETournamentBans;
  /** 开始答题的时刻与其间暂停掉的时间：总计时制只算答题中的时间。 */
  readonly startedAt: number;
  pausedMs: number;
  /** 作废的原因；没有作废为 null。 */
  voidNote: string | null;
  /** 结算后各方的结果；没结算为空。 */
  outcomes: readonly CEETournamentOutcome[];
}
/** 裁判记录里的一条：作废、清空系列，以及没等人到齐就往下走。照常开题与继续不记。 */
export interface CEETournamentPlayRuling {
  readonly kind: "void" | "start" | "resume" | "resetBans";
  readonly at: number;
  /** 当时是第几题。 */
  readonly number: number;
  /** 作废的原因，或当时在等谁。 */
  readonly note: string | null;
  readonly by: readonly string[];
}
export interface CEETournamentPlay {
  readonly frozen: CEETournamentFrozen;
  lastAt: number;
  readonly room: CEERoom;
  readonly usedAnswers: number[];
  /** 出现过的作品系列各叫什么，供列出已锁的系列。 */
  readonly franchiseNames: Map<string, string>;
  question: CEETournamentQuestion | null;
  series: CEETournamentSeries;
  bans: CEETournamentBans;
  /** 选手数据：结算一题添一笔。 */
  tally: CEETournamentTally;
  readonly collectRating11: boolean;
  readonly rulings: CEETournamentPlayRuling[];
  /** 导播的 X 光开着。 */
  xray: boolean;
  /** 暂停中：各方本题还剩多久，继续时原样接上。 */
  pause: { since: number; remaining: Map<string, number> } | null;
}

// ---------- 建立 ----------

const teamNumber = (frozen: CEETournamentFrozen, entrantId: string) =>
  frozen.entrants.findIndex((entrant) => entrant.id === entrantId) + 1;

function createSeat(
  frozen: CEETournamentFrozen,
  seat: CEETournamentFrozen["seats"][number],
  at: number
): CEEPlayerRecord {
  return {
    id: seat.memberId,
    name: seat.label,
    team: teamNumber(frozen, seat.entrantId),
    online: true,
    ready: true,
    membership: "active",
    score: 0,
    status: "waiting",
    attempts: 0,
    marks: "",
    syncCompleted: false,
    sessionToken: "",
    joinedAt: at,
    lastSeenAt: at,
  };
}

export function createCEETournamentPlay(
  matchId: string,
  frozen: CEETournamentFrozen,
  at: number,
  collectRating11 = false
): CEETournamentPlay {
  const entrantIds = frozen.entrants.map((entrant) => entrant.id);
  return {
    frozen,
    lastAt: at,
    room: {
      id: matchId,
      name: matchId,
      visibility: "private",
      allowSpectators: false,
      hostPlayerId: "",
      players: new Map(frozen.seats.map((seat) => [seat.memberId, createSeat(frozen, seat, at)])),
      settings: { ...createDefaultCEESettings(), ...frozen.rules.settings },
      phase: "waiting",
      roundNumber: 0,
      setterPlayerId: null,
      phaseDeadlineAt: null,
      round: null,
      summary: null,
      chat: [],
      spectatorRequests: new Map(),
      createdAt: at,
      lastActivityAt: at,
    },
    usedAnswers: [],
    franchiseNames: new Map(),
    question: null,
    series: createCEETournamentSeries(
      entrantIds,
      frozen.bestOf,
      ceeTournamentHeadStartsOf(frozen.entrants)
    ),
    bans: createCEETournamentBans(entrantIds),
    tally: [],
    collectRating11,
    rulings: [],
    xray: false,
    pause: null,
  };
}

/** 复制一份，好在上面试着应用下一件事。打过的题越攒越多，却不会再变，所以不跟着复制。 */
export const copyCEETournamentPlay = ({
  tally,
  ...play
}: CEETournamentPlay): CEETournamentPlay => ({ ...structuredClone(play), tally });

// ---------- 查询 ----------

export const ceeTournamentEntrantOf = (play: CEETournamentPlay, seatId: string): string =>
  play.frozen.seats.find((seat) => seat.memberId === seatId)!.entrantId;

/** 这一方本题的作答单位；没在答题、或本题不参赛时没有。 */
export const ceeTournamentUnitOf = (
  play: CEETournamentPlay,
  entrantId: string
): CEEUnit | undefined => play.room.round?.units.get(`team:${teamNumber(play.frozen, entrantId)}`);

/** 本局已分胜负、整场还没结束，等开下一局。 */
export const isCEETournamentBetweenGames = ({ series }: CEETournamentPlay): boolean =>
  series.game.phase === "finished" && series.ranking === null;

/** 名次线上的加赛没有这一方，不用再答。 */
export const isCEETournamentBenched = (play: CEETournamentPlay, entrantId: string): boolean =>
  play.series.game.phase === "overtime" && !play.series.game.contenders.includes(entrantId);

export function ceeTournamentEntrantStatus(
  play: CEETournamentPlay,
  entrantId: string
): CEEPlayerStatus {
  const unit = ceeTournamentUnitOf(play, entrantId);
  if (!unit) return "waiting";
  const statuses = unit.memberIds.map((seatId) => play.room.players.get(seatId)!.status);
  return statuses.find((status) => status === "solved") ?? statuses[0]!;
}

/** 本题还能行动的席位：掉线要不要暂停、要等谁回来，都只看他们。 */
export const ceeTournamentActiveSeats = (play: CEETournamentPlay): string[] =>
  play.question?.phase === "guessing"
    ? [...play.room.players.values()]
        .filter((player) => player.status === "playing")
        .map((player) => player.id)
    : [];

/** 下一次有人到时的时刻；没在答题、暂停中或不限时为 null。 */
export function ceeTournamentPlayDeadline(play: CEETournamentPlay): number | null {
  if (play.question?.phase !== "guessing" || play.pause) return null;
  const deadlines = [...play.room.round!.units.values()].flatMap((unit) => unit.deadlineAt ?? []);
  return deadlines.length > 0 ? Math.min(...deadlines) : null;
}
