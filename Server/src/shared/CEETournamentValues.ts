// ==================== 赛事的纯值 ====================
// 限额、线索清单与缺省规则：服务端 schema 与客户端表单共用。不依赖 schema，可以进浏览器首屏包。
import type {
  CEETournamentFlow,
  CEETournamentFormat,
  CEETournamentScoring,
} from "./CEETournamentRules";
import type { CEETournamentPredictionSpec } from "./CEETournamentPredictions";

export const CEE_TOURNAMENT_LIMITS = {
  /** 时间最晚到 9999 年底：再往后数据库的时间列存不下。 */
  latestAt: 253_402_300_799_999,
  titleLength: 80,
  noticeLength: 4000,
  teamNameLength: 32,
  stageNameLength: 24,
  labelLength: 48,
  noteLength: 200,
  chatLength: 200,
  teams: 128,
  members: 512,
  /** 还没用掉的邀请码最多同时留这么多。 */
  invites: 256,
  invitesPerCommand: 64,
  /** 一次命令最多填进多少人。 */
  rosterPerCommand: 128,
  /** 赛程最多要打的场数；表演赛另算。 */
  matches: 512,
  exhibitions: 64,
  /** 一名主办方同时留着的、还没开打的赛事数。 */
  owned: 50,
  /** 练习房只存在内存里。总时长从建房算起，从头再来也不续期。 */
  practicesPerTournament: 8,
  practicesPerAccount: 3,
  practiceIdleMs: 15 * 60_000,
  practiceLifetimeMs: 6 * 3_600_000,
  stages: 32,
  /** 一个阶段的参赛方上限，也是一场对局最多几方。 */
  entrants: 64,
  splitGroups: 16,
  swissWins: 6,
  leagueLegs: 12,
  /** 猜中答案、猜到同系列各记几分；循环赛的名次分也用这个上限。 */
  points: 1000,
  matchPoint: 100_000,
  clockMinutes: 600,
  questions: 500,
  overtimeTarget: 1000,
  resetBansEvery: 1000,
  seatsPerMatch: 256,
  refereesPerMatch: 16,
  /** 一次命令最多安排几场，够排完一整轮。 */
  matchesPerCommand: 64,
  matchWindowMs: 365 * 86_400_000,
  /** 到结束时刻还没答完的题最多再等这么久，之后作废。 */
  drainMs: 5 * 60_000,
  /** 裁判合议多久没有结果就作废。 */
  motionMs: 2 * 60_000,
  /** 无人值守抽签每隔这么久揭晓一签。 */
  drawStepMs: 4_000,
  predictions: 200,
  predictionsPerCommand: 64,
  predictionTitleLength: 60,
  predictionOptionLength: 40,
  /** 自定义预测与「谁最高」最多几个选项。 */
  predictionOptions: 16,
  predictionLine: 1_000_000,
  stake: 1_000_000_000,
  /** 财富榜列到第几名。 */
  purseBoard: 50,
} as const;

/** 「立刻捡钱」的数额，单位是枚。只在一个赛事里有用，不能充值也不能兑换。 */
export const CEE_TOURNAMENT_PURSE = {
  /** 每人进场就有。 */
  start: 1_000,
  /** 开赛之后每天能捡一次。 */
  daily: 100,
  minStake: 10,
  /** 每个选项预先放进去的底池：没几个人押时倍率也不会太离谱。 */
  seed: 100,
  /** 硬币每升一级发多少，依次是升到银币、金币、钻石币。 */
  upgrades: [200, 400, 800],
} as const;

/** 页面和拒绝下注的回执都解释服务端给出的限制，不从参赛身份再猜一次。 */
export function ceeTournamentBetLimitReason(
  kind: CEETournamentPredictionSpec["kind"],
  allowed: readonly string[]
): string {
  if (kind === "custom") return "结果由主办方公布，能管理赛事的人不能押";
  if (!allowed.length) return "结果和你有关，不能押";
  return kind === "champion" ? "只能押自己代表的一方拿第一" : "这一场有你，只能押自己这一方";
}

/** 赛事通行证的四种硬币，从低到高。参加就有铜币。 */
export const CEE_TOURNAMENT_COINS = ["bronze", "silver", "gold", "diamond"] as const;
export type CEETournamentCoin = (typeof CEE_TOURNAMENT_COINS)[number];
/**
 * 升到银币、金币、钻石币各要猜过几个阶段。有阶段作废之后，要求跟着降到剩下的个数，
 * 不然谁都升不满。服务端结算与页面上的显示用同一条。
 */
export const ceeTournamentCoinTiers = (tiers: readonly number[], live: number): number[] =>
  tiers.map((tier) => Math.max(1, Math.min(tier, live)));

/** 主办方颁奖时，MVP 与 EVP 各最多几位。 */
export const CEE_TOURNAMENT_STAR_LIMITS = { MVP: 1, EVP: 10 } as const;

/**
 * 押对的一注派回多少：全部彩池由押对的几个选项平分，再按各人在那一项里的份额分；至少拿回本金。
 * 服务端结算与页面上的预估用同一条。
 */
export const ceeTournamentPayout = (
  stake: number,
  { total, own, winners }: { total: number; own: number; winners: number }
): number => Math.floor(stake * Math.max(1, total / (winners * own)));

/** 多选整组共用一注，每个候选项只垫一次底，不为指数级的所有组合预置底池。 */
export interface CEETournamentCombinationPool {
  total: number;
  /** 只列有人押过的组合，不含底池。 */
  stakes: Record<string, number>;
}
/** 自定义选项的编号是十进制序号，组合与勾选先后无关。 */
export const ceeTournamentCombinationKey = (options: readonly string[]): string =>
  [...options].sort((a, b) => Number(a) - Number(b)).join(",");

/** 已下的总注额与当前彩池用于结算。预估时 stake 包含加注，additional 只传还没投进池里的部分。 */
export const ceeTournamentCombinationPayout = (
  stake: number,
  options: readonly string[],
  pool: CEETournamentCombinationPool,
  additional = 0
): number =>
  ceeTournamentPayout(stake, {
    total: pool.total + additional,
    own:
      CEE_TOURNAMENT_PURSE.seed +
      (pool.stakes[ceeTournamentCombinationKey(options)] ?? 0) +
      additional,
    winners: 1,
  });

/**
 * 赛事编号的写法，也是赛事链接里的那一段：去掉容易看错的 0、1、I、O，字母一律大写。
 * 邀请码用同一套字母，只是更长，猜不出来。
 */
export const CEE_TOURNAMENT_ID = {
  alphabet: "23456789ABCDEFGHJKLMNPQRSTUVWXYZ",
  length: 8,
  inviteLength: 12,
} as const;

/**
 * 主办方可以逐项公开的线索，次序即界面上的次序。`year` 同时管最早与最晚登场；
 * `sharedAppearances` 列出与答案共同登场的作品；`franchise` 只说是不是同一作品系列。
 */
export const CEE_TOURNAMENT_CLUES = [
  "gender",
  "popularity",
  "appearancesCount",
  "rating",
  "year",
  "subjectTags",
  "characterTags",
  "voiceActors",
  "extraTags",
  "sharedAppearances",
  "franchise",
] as const;
export type CEETournamentClue = (typeof CEE_TOURNAMENT_CLUES)[number];

/** 工作人员的身份，次序即界面上的次序；一个人可以同时有几个，也可以同时是选手。 */
export const CEE_TOURNAMENT_STAFF = ["admin", "referee", "director"] as const;
/** upcoming：没到开始时刻；running：进行中；finished：已决出全部名次，或过了结束时刻。 */
export const CEE_TOURNAMENT_PHASES = ["upcoming", "running", "finished"] as const;
/** members：只有成员能看赛况，其余人只看主页；link：拿到链接就能看，不进大厅；public：另外列在大厅。 */
export const CEE_TOURNAMENT_VISIBILITIES = ["members", "link", "public"] as const;
/** open：谁都能报名；invite：只能凭一次性邀请码；closed：不收报名，名单由主办方填。 */
export const CEE_TOURNAMENT_REGISTRATION_MODES = ["open", "invite", "closed"] as const;
export type CEETournamentStaffRole = (typeof CEE_TOURNAMENT_STAFF)[number];

export const CEE_TOURNAMENT_SCORING: CEETournamentScoring = {
  franchisePoints: 1,
  exactPoints: 3,
  win: { mode: "matchPoint", target: 30, clinch: true },
  overtime: { mode: "race", target: 4 },
  bans: { every: null, onOvertime: true, betweenGames: false },
};
/** 默认实时展示作答。主办方可推迟到本题结束，答案在本题结束后向观众公布。 */
export const CEE_TOURNAMENT_FLOW: CEETournamentFlow = {
  pauseOnDisconnect: true,
  autoStart: false,
  spectate: "live",
  reveal: "settled",
};

/** 新增阶段时的起始打法，也是赛制下拉的次序。 */
export const CEE_TOURNAMENT_FORMATS: {
  [K in CEETournamentFormat["kind"]]: Extract<CEETournamentFormat, { kind: K }>;
} = {
  single: {
    kind: "single",
    size: 2,
    keep: 1,
    until: 1,
    bestOf: 3,
    finalBestOf: 5,
    thirdPlace: false,
  },
  double: {
    kind: "double",
    size: 2,
    keep: 1,
    until: 1,
    bestOf: 3,
    finalBestOf: 5,
    resetFinal: true,
  },
  swiss: {
    kind: "swiss",
    size: 2,
    up: 1,
    down: 1,
    wins: 3,
    losses: 3,
    bestOf: 1,
    deciderBestOf: 3,
  },
  league: { kind: "league", size: 2, legs: 1, bestOf: 1, points: [1, 0] },
  split: { kind: "split", groups: 2 },
};
