// ==================== 赛事与对局视图 ====================
// 服务端按身份裁剪好的只读快照。账号 ID 从不出现在这里；看不到的内容给 null 或空数组。
import type { CEECharacterSummary, CEECharacterView, CEEFeedback, CEEGuess } from "./CEE";
import type { CEETournamentChronicle } from "./CEETournamentChronicle";
import type { CEETournamentBucket, CEETournamentSeat } from "./CEETournamentPlan";
import type {
  CEETournamentBestOf,
  CEETournamentCrew,
  CEETournamentFormatKind,
  CEETournamentGrant,
  CEETournamentInfo,
  CEETournamentMatchDraft,
  CEETournamentMatchRules,
  CEETournamentPlayerStatus,
  CEETournamentRegistrationMode,
  CEETournamentRuleOverrides,
  CEETournamentRuling,
  CEETournamentStage,
  CEETournamentStarRules,
  CEETournamentUnit,
} from "./CEETournamentRules";
import type { CEETournamentStarPick } from "./CEETournamentStars";
import type { CEETournamentPackedStats, CEETournamentPlayerTotal } from "./CEETournamentStats";
import type { CEE_TOURNAMENT_PHASES, CEETournamentStaffRole } from "./CEETournamentValues";

// ---------- 大厅 ----------

export type CEETournamentPhase = (typeof CEE_TOURNAMENT_PHASES)[number];
/** 本人在赛事里的身份，可以同时有几个；applicant 是报了名还没通过。 */
export type CEETournamentDuty =
  "owner" | CEETournamentStaffRole | "player" | "applicant" | "substitute";

/** 前几名里的一方。 */
export interface CEETournamentFinisher {
  /** 并列的相同。 */
  rank: number;
  name: string;
  /** 队伍的队员；个人参赛为空。 */
  members: string[];
  /** 最后一个阶段的得分，只有往届记录里有；没有为 null。 */
  points: number | null;
}
/** 一条赛程的前几名，从头名起至多到第八名。 */
export interface CEETournamentTrackFinishers {
  /** 同 {@link CEETournamentBoard} 的 title。 */
  title: string | null;
  finishers: CEETournamentFinisher[];
}
/** 写在大厅卡片上的一场正在打的对局：谁对谁、此刻几比几。 */
export interface CEETournamentPlaying extends CEETournamentLiveScore {
  matchId: string;
  substitutions?: CEETournamentSubstitution[];
  title: string;
  /** 在哪个阶段；表演赛为 null。 */
  stageName: string | null;
  bestOf: CEETournamentBestOf;
  /** 各方的名字，次序同比分。 */
  names: string[];
}
export interface CEETournamentListEntry {
  id: string;
  title: string;
  /** 由 BakaGame 管理员认定的官方赛事。 */
  official: boolean;
  duties: CEETournamentDuty[];
  phase: CEETournamentPhase;
  startAt: number;
  /** 什么时候结束：还没结束的是计划的时刻，打完了的是最后一场打完的时刻。 */
  endAt: number;
  registration: CEETournamentRegistrationMode;
  /** 现在可以报名（凭邀请码也算）。 */
  applying: boolean;
  /** 赛制图的缩略：各阶段在第几层、怎么打、几方；看不到赛况时为空。 */
  outline: Array<{
    layer: number;
    kind: CEETournamentFormatKind;
    unit: CEETournamentUnit;
    /** 每场几方；分组为 0。 */
    size: number;
    entrants: number;
  }>;
  /** 往届记录没有赛制图，直接写明怎么打，时刻也没有那么准；别的赛事为 null。 */
  chronicle: Pick<CEETournamentChronicle, "precision" | "format"> | null;
  /** 已通过的选手数；看不到赛况、或往届记录的名单不全时为 null。 */
  players: number | null;
  /** 正在进行的对局数；看不到赛况时为 0。 */
  live: number;
  /** 其中最先开打的一场，有别的在打就不选表演赛；没有对局在打、或看不到赛况为 null。 */
  playing: CEETournamentPlaying | null;
  /**
   * 决出了唯一头名的各条赛程。整个赛事结束才给：先打完的一条不能当成赛事的结果。
   */
  tracks: CEETournamentTrackFinishers[];
}
/** 大厅推送：没结束的公开赛事，以及本人在名单上的；已完成的按页另取。 */
export interface CEETournamentLobbyView {
  /** 有共建者徽章或是站点管理员，可以办赛。 */
  canCreate: boolean;
  tournaments: CEETournamentListEntry[];
}
/** 已完成赛事的翻页位置：上一页最后一条的结束时刻与编号。 */
export interface CEETournamentArchivePage {
  tournaments: CEETournamentListEntry[];
  next: { endAt: number; id: string } | null;
}

// ---------- 人员 ----------

export interface CEETournamentTeam {
  id: string;
  name: string;
}
/** 已通过的选手，所有能看赛况的人都看得到。 */
export interface CEETournamentPlayer {
  id: string;
  label: string;
  teamId: string | null;
  /** 整届结束时才确定。历史对局、数据与赛程编号仍按当时的身份查。 */
  successor?: { id: string; label: string };
}
/** 一场对局里实际出场的人和他代替的选手。 */
export interface CEETournamentSubstitution {
  originalId: string;
  originalLabel: string;
  memberId: string;
  label: string;
  entrantId: string;
}
/** 同一替补在同一原选手席位上打完的小局，分母为该席位整届正式比赛打完的小局。 */
export interface CEETournamentSubstitutionStanding extends Omit<
  CEETournamentSubstitution,
  "entrantId"
> {
  games: number;
  totalGames: number;
  /** null 表示整届尚未结算，含赛事到期后仍有正式对局可以继续作答的收尾期。 */
  tookOver: boolean | null;
}
export interface CEETournamentStaffMember {
  id: string;
  label: string;
  roles: CEETournamentStaffRole[];
}
/** 名单上的一个人，只给他自己与管理员。 */
export interface CEETournamentMemberView {
  id: string;
  label: string;
  /** 创建者：不能移出名单，也不能换成别人的账号。 */
  creator: boolean;
  staff: CEETournamentStaffRole[];
  player: CEETournamentPlayerStatus;
  teamId: string | null;
  /** 报名时填的想去的队伍，供主办方分队参考。 */
  teamWish: string | null;
  /** 预填名单里还没登录过的人：打码的 QQ 号；已经对上账号的为 null。 */
  awaiting: string | null;
  /** 已经上过场：不能再移出名单，也不能换绑账号。 */
  seated: boolean;
}
export interface CEETournamentInviteView {
  code: string;
  grant: CEETournamentGrant;
  /** 用掉它的成员；还没用为 null。 */
  memberId: string | null;
}

/** 一个还能用的邀请码给什么：拿到码的人还不在名单上，队伍直接给名字。 */
export interface CEETournamentInviteOffer {
  staff: CEETournamentStaffRole[];
  player: boolean;
  team: string | null;
}

// ---------- 对局列表 ----------

/** 一局的比分，各数组次序同对局的 entrantIds。 */
export interface CEETournamentGameScore {
  scores: number[];
  /** 加时里猜中的题数（回合制为赢下的回合数）；没进加时为 null，没参加加赛的一方为 null。 */
  extra: (number | null)[] | null;
}
/** 赛果。`awarded` 是裁定（弃赛、缺席或到时未分胜负），`note` 写明原因。 */
export interface CEETournamentMatchResult {
  /** 从高到低分批的名次，同一批并列；一对一就是 [[胜者], [负者]]。 */
  ranking: string[][];
  reason: "played" | "awarded";
  /** 正常打完过。改判之后仍为真：押的按新赛果重算；没打完就裁定的为假。 */
  completed: boolean;
  /** 第一次有赛果的时刻，改判不变。 */
  endedAt: number;
  /** 各方赢下的局数与打完的各局比分，次序同对局的 entrantIds；裁定的照当时打到的记。 */
  wins: number[];
  games: CEETournamentGameScore[];
  note: string | null;
}
/** 正在打的对局此刻的比分，供对阵图与观战列表显示；各数组次序同 entrantIds。 */
export interface CEETournamentLiveScore extends CEETournamentGameScore {
  /** 此刻的名次，并列的相同：加赛与同分怎么比只在服务端算，别处不拿得分自己排。 */
  ranks: number[];
  /** 打到第几题，各局连着数；新的一局还没开题为 null。 */
  question: number | null;
  wins: number[];
  /** 第几局，从 1 起；打完一局、还没开下一局时仍是打完的那一局。 */
  game: number;
  betweenGames: boolean;
}
export interface CEETournamentMatchEntry {
  id: string;
  substitutions?: CEETournamentSubstitution[];
  title: string;
  /** 赛程里的场次；表演赛为 null。 */
  nodeId: string | null;
  /** 表演赛的各方与它挂在哪个阶段旁边；赛程里的对局为 null。 */
  exhibition: {
    stageId: string | null;
    sides: Array<{ id: string; name: string; memberIds: string[] }>;
  } | null;
  entrantIds: string[];
  bestOf: CEETournamentBestOf;
  startAt: number;
  endAt: number;
  /** waiting：还没开题；live：开过题、没出结果；done：有了结果；expired：过了结束时刻仍无结果，等主办方裁定。 */
  status: "waiting" | "live" | "done" | "expired";
  /** 开过题。没开过的还能修改或删除安排，过了结束时刻、或已经直接裁定了胜者也一样能删。 */
  begun: boolean;
  /** 已开赛且实际规则与当前配置不同时，供详情与复制还原开赛时的规则。 */
  frozenRules?: CEETournamentMatchRules;
  live: CEETournamentLiveScore | null;
  result: CEETournamentMatchResult | null;
  /** 这一场单独改过的规则段与局数，供赛制说明另列；没改的不在内。 */
  overrides: CEETournamentRuleOverrides & { bestOf?: CEETournamentBestOf };
  /** 整份安排，只给管理员，供修改时回填。 */
  draft: CEETournamentMatchDraft | null;
  crew: CEETournamentCrew | null;
}

// ---------- 赛程 ----------

/** upper/lower/final/third 属于淘汰赛；swiss 与 league 是瑞士轮与循环赛。 */
export type CEETournamentLane = "upper" | "lower" | "final" | "third" | "swiss" | "league";
export interface CEETournamentSlot {
  entrantId: string | null;
  /** 淘汰赛里一开始就知道从哪来：本阶段第几号种子（从 0 起），或某一场的第几名；其余为 null。 */
  source: { seed: number } | { node: string; rank: number } | null;
}
export interface CEETournamentNode {
  id: string;
  lane: CEETournamentLane;
  /** 从 1 起。 */
  round: number;
  index: number;
  /** 轮空的一场只有一方。 */
  slots: CEETournamentSlot[];
  /** 前几名算胜（晋级、留在胜者组或记一胜），后几名算负；循环积分的混战两项都是 0。 */
  up: number;
  down: number;
  bestOf: CEETournamentBestOf;
  /** 瑞士轮：开打前这一格的胜负数。 */
  record: [number, number] | null;
  /**
   * pending：等前面打完；undrawn：人齐了，等抽签；ready：可以安排；scheduled：已安排；
   * bye：轮空；skipped：不需要重置决赛。
   */
  status: "pending" | "undrawn" | "ready" | "scheduled" | "done" | "bye" | "skipped";
  matchId: string | null;
  /** 对阵未定时的预排。未生成正式对局，完整安排和人员指派只给管理员。 */
  plan?: Pick<CEETournamentMatchEntry, "id" | "title" | "startAt" | "endAt" | "draft" | "crew">;
}
/** 瑞士轮与循环赛的榜，已按名次排好。 */
export interface CEETournamentTableRow {
  entrantId: string;
  played: number;
  wins: number;
  losses: number;
  /** 循环赛的积分；瑞士轮为 0。 */
  points: number;
  gameWins: number;
  gameLosses: number;
  /** 对手分：打过的对手净胜场之和，只在瑞士轮用来排先后。 */
  strength: number;
  /** 剩下的怎么打都落在第几到第几名，按最宽的算；定下来的两个数相同。 */
  ranks: [from: number, to: number];
  /** 瑞士轮打满胜场或负场后的去向；还没定、或不是瑞士轮为 null。 */
  outcome: "advanced" | "eliminated" | null;
}
/** 一轮抽签。没揭晓的签位对谁都不给，包括主办方。 */
export interface CEETournamentDrawView {
  /** 轮次键，同场次编号里的那一段。 */
  round: string;
  /** instant 是抽好直接公布；其余两种是直播抽签。 */
  reveal: "instant" | "manual" | "auto";
  /** 直播抽签的约定时刻。 */
  at: number | null;
  /** scheduled：约好了还没开始；drawing：正在揭晓；done：全部揭晓。 */
  status: "scheduled" | "drawing" | "done";
  /** 签池里的各方，按种子排。 */
  pool: string[];
  /** 抽出来的各场（或各组），没揭晓的签位为 null；还没开始为空。 */
  groups: (string | null)[][];
  revealed: number;
  total: number;
  /** 自动揭晓时下一签翻开的时刻；手动的、没在抽的为 null。 */
  nextAt: number | null;
}
/** 主办方亲手排的一轮：人齐了才有。 */
export interface CEETournamentManualRound {
  round: string;
  /** 各场（或各组）坐谁；还没排时是一份按种子排出来的草案。 */
  groups: string[][];
  /** 相邻的几场是一个池，人只能在池里换位：瑞士轮按战绩分池，其余只有一个。各池占几场，加起来就是全部。 */
  pools: number[];
  placed: boolean;
}
export interface CEETournamentStageView extends CEETournamentStage {
  /** waiting：来源阶段没打完，或人还没排满；running：可以打；finished：名次已定。 */
  status: "waiting" | "running" | "finished";
  /** 抽过签、排过对阵或对局：连种子名单也不能再改。 */
  locked: boolean;
  /** 从左往右第几层，同层即同级。 */
  layer: number;
  /** 种子位，次序即种子次序；上游打完后填上编号。 */
  seats: CEETournamentSeat[];
  nodes: CEETournamentNode[];
  table: CEETournamentTableRow[];
  /** 瑞士轮每个战绩格预计几场，画还没排出来的轮次。 */
  buckets: CEETournamentBucket[];
  draws: CEETournamentDrawView[];
  /** 人已经齐了、还没抽的轮次；双败的胜者组和败者组可以同时在内。 */
  drawable: string[];
  /** 主办方亲手排的阶段里，人已经齐了的各轮，排没排都在内。 */
  manual: CEETournamentManualRound[];
  /** 分组阶段分好的各组，按种子分的与抽签分的都在内；还没分好、或不是分组阶段时为空。 */
  groups: string[][];
}

/** 成绩排名的一行。`from`–`to` 是可能的名次区间，`settled` 为真时即最终名次（并列则区间相同）。 */
export interface CEETournamentStanding {
  entrantId: string;
  from: number;
  to: number;
  settled: boolean;
  /** 走到了哪个阶段。 */
  stageId: string;
  wins: number;
  losses: number;
  gameWins: number;
  gameLosses: number;
}
/** 一条赛程的成绩排名：赛制图里互不相连的部分各有一张。 */
export interface CEETournamentBoard {
  /** 有好几条赛程时这一条叫什么；只有一条时为 null。 */
  title: string | null;
  stageIds: string[];
  unit: CEETournamentUnit;
  rows: CEETournamentStanding[];
}

/** 评出来的一位 MVP 或 EVP。 */
export interface CEETournamentStar extends CEETournamentStarPick {
  /** 他在整个赛事里的数据；一场都没打过为 null。 */
  total: Omit<CEETournamentPlayerTotal, "memberId"> | null;
}

// ---------- 赛事页 ----------

/**
 * 赛事页里因人而异的一小份，与整张赛事页分开推：后者很大，同一档身份的人共用一份，
 * 几十名选手开着页面时不用各算一遍。
 */
export interface CEETournamentSelfView {
  tournamentId: string;
  duties: CEETournamentDuty[];
  /** 能管理这个赛事：创建者、管理员与站点管理员。 */
  manage: boolean;
  /** 是站点管理员：能强行改动已经定下的赛程。 */
  admin: boolean;
  /** 是创建者：只有他能在这里删除赛事。 */
  own: boolean;
  /** 名单上的本人；不在名单上为 null。 */
  member: CEETournamentMemberView | null;
  /** 能以选手或工作人员的身份进场的对局。 */
  enter: string[];
  /** 本人有开练习房的身份，数量上限另在创建时核对。 */
  canCreatePractice: boolean;
  /** 只列给名单上的工作人员与已通过的选手；其余人凭链接进入。 */
  practices: CEETournamentPracticeEntry[];
}
/** 站点管理员强行改动之前要核对的：除了他点名的那一处，还会跟着作废哪些抽签（含排好的对阵）与对局。 */
export interface CEETournamentLoss {
  draws: Array<{ stageId: string; round: string }>;
  matchIds: string[];
}
/** 赛事页的完整状态，只分看不到赛况、看得到赛况与能管理三档；打开后随改动推送。 */
export interface CEETournamentView {
  id: string;
  /** 整表替换类命令要带回这个号，别处先改过就拒绝。 */
  revision: number;
  official: boolean;
  /** 能不能看赛况；为假时只有主页内容，其余为空。 */
  open: boolean;
  phase: CEETournamentPhase;
  info: CEETournamentInfo;
  /** 创建者在名单上的名字。 */
  owner: string;
  rules: CEETournamentMatchRules;
  /** 赛制整体锁定了：锁定之后才能抽签、排对阵与安排赛程里的对局。 */
  locked: boolean;
  /** 正开着这个赛事页的人数。 */
  online: number;
  /** 最近的改动还没存进数据库，服务端正在重试；只告诉管理员。 */
  unsaved: boolean;
  applying: boolean;
  teams: CEETournamentTeam[];
  players: CEETournamentPlayer[];
  substitutions?: CEETournamentSubstitutionStanding[];
  staff: CEETournamentStaffMember[];
  /** 整份名单与邀请码，只给管理员。 */
  members: CEETournamentMemberView[];
  invites: CEETournamentInviteView[];
  matches: CEETournamentMatchEntry[];
  stages: CEETournamentStageView[];
  boards: CEETournamentBoard[];
  /** MVP 与 EVP，MVP 在前。赛事结束才公布，之前与看不到赛况时为空；往届的在 chronicle 里。 */
  stars: CEETournamentStar[];
  /** 两个奖项各怎么评；只告诉管理员，其余人为 null。 */
  starRules: CEETournamentStarRules | null;
  /** 往届记录：赛程与名次都在这里，上面三项为空。看不到赛况、或不是往届记录时为 null。 */
  chronicle: CEETournamentChronicle | null;
  /** 此刻还能参加的预测有几项。 */
  predictions: number;
  /** 截止了、等主办方公布结果的自定义预测有几项；只告诉管理员，其余人为 0。 */
  unanswered: number;
}

// ---------- 对局 ----------

/**
 * 一方本题答到哪了。`done` 是答完了但结果还不能说：对手在本题结束前、观众在作答公开前都只看到这个；
 * `solved` 猜中，`missed` 没猜中；没有在答题、或本题不参赛时为 `waiting`。
 */
export type CEETournamentEntrantStatus = "waiting" | "playing" | "done" | "solved" | "missed";
/**
 * 一方的本题进度。次数与限时能推出猜没猜中，答题期间只给看得到作答的人；
 * 对手已锁的系列则整场都不给选手看。
 */
export interface CEETournamentEntrantView {
  id: string;
  name: string;
  status: CEETournamentEntrantStatus;
  /** 本题已用的次数。 */
  attempts: number | null;
  /** 本题这一方的行动截止；不限时、已结束或暂停中为 null。 */
  deadlineAt: number | null;
  /** 暂停时冻结的剩余时间；没有暂停或不限时为 null。 */
  remainingMs: number | null;
  /** 开题时已锁的作品系列；本题刚猜到的不在内，免得泄露。 */
  bans: string[] | null;
}
export interface CEETournamentSeatView {
  id: string;
  label: string;
  /** 仅替补席位携带，id 和 label 始终指实际出场者。 */
  original?: { id: string; label: string };
  entrantId: string;
  online: boolean;
}
/** 一次猜测。线索按主办方放行的项裁剪。 */
export interface CEETournamentGuess extends Omit<CEEGuess, "character" | "feedback"> {
  entrantId: string;
  /** 猜中的角色就是答案：看的人还不能知道答案时为 null，只说有人猜中。与答案同名的错误猜测照常显示。 */
  character: CEECharacterSummary | null;
  /** 角色被隐去、或猜的是已锁系列时没有线索。 */
  feedback: CEEFeedback | null;
  /** 是否与答案同系列；没放行或无法判断为 null。 */
  franchise: boolean | null;
  /** 猜的是本方已锁的系列：照常消耗一次，不给线索也不计同系列分。 */
  banned: boolean;
}
/** 一方在这一题里的结果。只说到哪一步与加了几分，不说猜的是谁。 */
export interface CEETournamentOutcome {
  entrantId: string;
  /**
   * exact：猜中；franchise：没猜中，但猜到同系列得了分；miss：猜了没中；idle：到时都没猜。
   * 同系列没得分的一律算 miss：比分上看不出来的，不能从这里看出来。
   */
  kind: "exact" | "franchise" | "miss" | "idle";
  /** 第几次猜中的；没猜中为 null。 */
  attempt: number | null;
  /** 这一题给本局加的分；加时里不加分，恒为 0。 */
  gain: number;
}
export interface CEETournamentQuestionView {
  number: number;
  /** 这一题打在加时或加赛里。 */
  overtime: boolean;
  /** voided：作废，不计分也不锁系列，原因写在 `voidNote`。 */
  phase: "guessing" | "settled" | "voided";
  voidNote: string | null;
  /** 结算后各方的结果，次序同参赛方，没上场的不在内；答题中与作废的为空。 */
  outcomes: CEETournamentOutcome[];
  syncRound: number;
  guesses: CEETournamentGuess[];
  /** 赛事约定本题结束后才向观众公开作答，此刻先不给。 */
  hidden: boolean;
  /** 本题结束后公开答案。答题期间开 X 光只给本场当值裁判和导播。 */
  answer: CEECharacterView | null;
  /** 关 X 光时只给本场裁判核题。严禁在直播画面、猜测表及回放里使用。 */
  refereeAnswer?: CEECharacterView;
}

/** 记分板的一行。 */
export interface CEETournamentScoreRow {
  entrantId: string;
  score: number;
  /** 猜中的题数，混战同分时先比它。 */
  hits: number;
  /** 加时或加赛里的得分；没进加时、或已经不在加赛里为 null。 */
  extra: number | null;
  /** 已到赛点。 */
  matchPoint: boolean;
  /** 已赢的局数。 */
  wins: number;
  /** 本局此刻的名次，并列的相同。 */
  rank: number;
  /** 名次线上的加赛没有他，本题不参赛。 */
  benched: boolean;
}
/** 记分板：一对一与混战共用。 */
export interface CEETournamentScoreboard {
  phase: "regulation" | "overtime" | "finished";
  bestOf: CEETournamentBestOf;
  /** 第几局，从 1 起。 */
  game: number;
  /** 本局已分胜负、整场还没结束，等开下一局。 */
  betweenGames: boolean;
  rows: CEETournamentScoreRow[];
  /** 要分出先后的名次线：线上打平要加时或加赛。 */
  cuts: number[];
  /** 本局已结算的题数。 */
  questions: number;
  /** 总计时制：已经用掉的答题时间；`runningSince` 是正在走表的起点，准备、出题与暂停时为 null。 */
  clock: { limitMs: number; usedMs: number; runningSince: number | null } | null;
}
export interface CEETournamentPauseView {
  /** 已点继续：到这个时刻恢复。 */
  resumeAt: number | null;
}
export interface CEETournamentCrewMember {
  id: string;
  label: string;
  online: boolean;
}
/**
 * 合议没有通过的原因：有人反对、发起人撤回、过了时限、局面变化后已经不成立、
 * 或都同意了却没能执行（例如一时抽不出题）。
 */
export type CEETournamentMotionEnd = "rejected" | "withdrawn" | "expired" | "obsolete" | "failed";
/** 等其他裁判表态的裁决。通过的直接执行，不再留在这里；没通过的留一小会儿，让大家看清原因。 */
export interface CEETournamentMotionView {
  id: string;
  /** 裁判选的角色不在这里：工作人员不一定都该提前知道答案，看 `pick`。 */
  ruling: CEETournamentRuling;
  /** 裁判出题时选的角色，只给本场的裁判；系统抽题、或不是开题为 null。 */
  pick: CEECharacterSummary | null;
  /** 发起人与已经同意的裁判。 */
  by: string;
  approved: string[];
  /** 还没表态的裁判。 */
  pending: string[];
  /** 本人是发起人、已同意、还没表态，或不参与。 */
  self: "author" | "approved" | "pending" | null;
  expiresAt: number;
  /** 已经作废：原因与是谁反对或撤回的；还在等表态为 null。 */
  ended: { reason: CEETournamentMotionEnd; by: string | null } | null;
}
/** 本人此刻能做什么：由服务端判定，界面只照着给按钮。 */
export interface CEETournamentMatchActions {
  guess: boolean;
  start: boolean;
  void: boolean;
  resume: boolean;
  resetBans: boolean;
  nextGame: boolean;
  award: boolean;
  xray: boolean;
  /** 改这一场的裁判与导播。 */
  crew: boolean;
  /** 本场还可指定或撤销替补。 */
  substitute?: boolean;
}
/** 裁判记录里的一条：作废、清空系列、没等人到齐就往下走，以及裁定与改判。照常开题与继续不写。 */
export interface CEETournamentRulingEntry {
  kind: "void" | "start" | "resume" | "resetBans" | "award" | "reaward";
  at: number;
  /** 当时是第几题；裁定与改判为 null。 */
  number: number | null;
  /** 原因；没等人就往下走的写着当时在等谁。 */
  note: string | null;
  /** 裁定的名次；其余为 null。 */
  ranking: string[][] | null;
  /** 提出的人在前，其余是表示同意的，自动进行的为空；只给工作人员，其余为 null。 */
  by: string[] | null;
}
export interface CEETournamentPracticeEntry {
  /** 练习房编号，配原赛事编号用 matchOpen 打开。 */
  matchId: string;
  /** 创建时的来源。未安排时没有对局编号，表演赛没有场次编号。 */
  source: {
    nodeId: string | null;
    matchId: string | null;
    title: string;
    stageName: string | null;
    exhibition: boolean;
  };
  createdBy: string;
  createdAt: number;
  expiresAt: number;
  /** 已占席位含模拟选手与暂时掉线的人。 */
  occupied: number;
  capacity: number;
  status: "waiting" | "playing" | "paused" | "betweenGames" | "done";
  game: number;
  question: number | null;
}

export interface CEETournamentPracticeView extends CEETournamentPracticeEntry {
  /** 席位编号对应 seats[].id；原选手名字与在线状态仍读 seats。 */
  occupants: Array<
    { seatId: string; kind: "empty" | "bot" } | { seatId: string; kind: "account"; label: string }
  >;
  /** sit 只可选空位，leave 只可选自己的席位，manage 可腾空、放模拟选手、重开与关房。 */
  actions: { sit: boolean; leave: boolean; manage: boolean; switchRole: boolean };
  clientNotice: string;
}

export interface CEETournamentChatMessage {
  id: string;
  createdAt: number;
  channel: "team" | "all";
  /** 当前账号所发。练习房的同一席位可能先后坐过不同账号，不能只比对 memberId。 */
  mine?: boolean;
  memberId: string;
  label: string;
  role: "player" | "referee" | "director";
  entrantId: string | null;
  text: string;
}

export interface CEETournamentMatchView {
  /** 服务端按发送时的范围裁剪。channel 指本人此刻能发到哪里，null 表示只读。 */
  chat: {
    channel: CEETournamentChatMessage["channel"] | null;
    /** 仅练习房里已入座的本人可见。发言时原样带回，换座或重开后失效。 */
    seatSessionId?: string;
    messages: CEETournamentChatMessage[];
  };
  /** 正式对局为 null。练习房的赛果、作答与数据只留到从头再来或关房。 */
  practice: CEETournamentPracticeView | null;
  id: string;
  tournamentId: string;
  /** 赛事名：对局页与直播画面不另外打开赛事页。 */
  tournamentTitle: string;
  title: string;
  exhibition: boolean;
  /** 所在的阶段；不挂阶段的表演赛为 null。 */
  stageName: string | null;
  /** 赛事里有几个真正比赛的阶段；不止一个时，这一场的名字要带上阶段才分得清。 */
  stages: number;
  /** 赛事主页列着裁判的名字：本场的裁判是谁不告诉选手，但可以指他去那里找人。 */
  refereesListed: boolean;
  /** 正式对局里有执裁资格的管理员是否仍在监看，尚不必参与合议。 */
  refereeStandby?: boolean;
  /** 仅正式对局有双重资格的管理员。选择当页身份，不改变其他页面。 */
  staffRole?: "standby" | "referee" | "director";
  /** 本人在这场的身份：坐在场上的人只算选手。 */
  duties: CEETournamentDuty[];
  /** 选手自己的席位；其余身份为 null。 */
  seatId: string | null;
  /**
   * 选手此刻用的不是 BakaGame 客户端、或版本过低：只看得到比分，不能作答，也不算到场。
   * 其余身份用什么看都可以，恒为 null。
   */
  clientIssue: "required" | "outdated" | null;
  /** before：未开始；open：可开题；draining：到时但本题未完；closed：已结束。 */
  phase: "before" | "open" | "draining" | "closed";
  startAt: number;
  endAt: number;
  rules: CEETournamentMatchRules;
  entrants: CEETournamentEntrantView[];
  seats: CEETournamentSeatView[];
  question: CEETournamentQuestionView | null;
  board: CEETournamentScoreboard;
  /** X 光开关的真实状态，不代表本人能看答案。答案是否可见以 question.answer 为准。 */
  xray: boolean;
  pause: CEETournamentPauseView | null;
  /** 中途掉线、比赛在等他回来的人；裁判可以决定不等。 */
  waitingFor: string[];
  /** 该在场的人不在，开题或继续前要裁判确认“不等了”：缺谁；只给工作人员，没有缺人为 null。 */
  hold: string | null;
  /** 有资格的裁判与导播；只给工作人员。 */
  referees: CEETournamentCrewMember[];
  directors: CEETournamentCrewMember[];
  crew: CEETournamentCrew | null;
  /** 名单上的工作人员，换裁判与导播时从里面挑；只给能换的人，其余为空。 */
  staff: CEETournamentStaffMember[];
  motion: CEETournamentMotionView | null;
  /** 有裁决在等其他裁判表态：谁都看得到在等，内容与是谁只在 `motion` 里给工作人员。 */
  deliberating: boolean;
  result: CEETournamentMatchResult | null;
  rulings: CEETournamentRulingEntry[];
  /** 各选手到上一题为止的数据；第一题还没结算为 null。 */
  stats: CEETournamentPackedStats | null;
  /** 自动开题的时刻；没开自动或还不满足条件为 null。 */
  autoStartAt: number | null;
  /** 现在不能开题的原因，只给工作人员。 */
  startBlock: string | null;
  actions: CEETournamentMatchActions;
}

// ---------- 回放 ----------

/** 放映里的一步：猜了一次、有人到时没猜、暂停与继续。 */
export interface CEETournamentLogStep {
  type: "guess" | "elapsed" | "paused" | "resumed";
  at: number;
  /** 这一步之后状态或次数变了的各方。每题独立 BP 时附当时已锁的系列。 */
  entrants: (Pick<CEETournamentEntrantView, "id" | "status" | "attempts"> &
    Partial<Pick<CEETournamentEntrantView, "bans">>)[];
}
interface CEETournamentLogMoment {
  board: CEETournamentScoreboard;
  entrants: CEETournamentEntrantView[];
}
/** 一题的经过。第几次「猜了一次」对应 `question.guesses` 里的第几条。 */
export interface CEETournamentQuestionLog {
  number: number;
  /** 打完之后的这一题：全部作答与答案。 */
  question: CEETournamentQuestionView;
  /** 揭晓之前只遮住实际猜中的记录。 */
  sealed: string[];
  before: CEETournamentLogMoment;
  after: CEETournamentLogMoment;
  steps: CEETournamentLogStep[];
}
/** 一场打完的对局有哪些题；每题的经过另取。 */
export interface CEETournamentMatchLog {
  match: CEETournamentMatchView;
  questions: {
    number: number;
    game: number;
    /** 开题前这一局各方的得分，次序同比分板。 */
    scores: number[];
    startedAt: number;
    endedAt: number;
    /** 作废的，以及整场被裁定时还没答完的。 */
    voided: boolean;
  }[];
}
