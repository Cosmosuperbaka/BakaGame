import { LRUCache } from "lru-cache";
import type { AntiCheatReviewStatus } from "../shared/ApiContract";
import type { ClientChannelProof } from "../shared/Model";

/**
 * P1 行为特征：只用服务端可观测数据打分，不依赖任何客户端上报。
 *
 * 输出只有「可疑度 + 复核条目」，**不自动封禁**；房间里可见的也只有「本局已记录」，
 * 不点名、不指控。采集覆盖全部增强房对局，判定与展示只发生在 `BakaAntiCheat` 房。
 */

export type CEEGuessClientType = "web" | "desktop" | "mobile";

/** 一次猜测的服务端可观测切片，随回合明细落进对局记录的时间线。 */
export interface CEEGuessSignal {
  guessId: string;
  playerId: string;
  playerName: string;
  /** 受理猜测时连接上的登录身份，仅供服务端归属复核。 */
  userId: string | null;
  /** 本局第几次猜测（队伍共享的次数，取提交时的值）。 */
  attempts: number;
  clientType: CEEGuessClientType;
  /** 受理时最近一次命中该候选的检索时间。未命中取最近一次角色查询，窗口内无查询为 null。 */
  searchedAt: number | null;
  /** 那次检索返回的候选里是否包含本次猜的角色 ID。 */
  searchMatched: boolean;
  correct: boolean;
  createdAt: number;
}

/** 检索过的连接上限：超出后淘汰最久没有检索的连接，防止按需扩张内存。 */
export const CEE_SEARCH_PROVENANCE_MAX = 20_000;
/** 每条连接在角色直搜各页合计保留的候选数。作品名册按完整页留存。 */
export const CEE_SEARCH_RESULT_IDS_MAX = 256;
/** 与客户端只读查询的复用时长一致。空列表也按页封顶。 */
export const CEE_SEARCH_REUSE_MS = 5 * 60_000;
const CEE_SEARCH_PAGES_MAX = 16;

interface SearchPage {
  owner: symbol;
  at: number;
  ids: number[] | Float64Array;
}

/**
 * 同一连接按增强房席位或排位系列赛隔离。客户端可能复用较早的候选，查询也会乱序返回，
 * 因此只保留最近几页的编号和返回时刻。弱映射避免台账延长房间、账号或系列赛的生命周期。
 */
export class CEESearchProvenance {
  private readonly recent = new Map<string, SearchPage[]>();
  private readonly owners = new WeakMap<object, symbol>();
  // 相同名册的编号跨连接共享。只缓存编号，不共享席位和查询时间，换版也不改写旧页。
  private readonly casts = new LRUCache<number, Float64Array>({
    maxSize: 2 * 1024 * 1024,
    sizeCalculation: (ids) => ids.byteLength,
  });
  constructor(
    private readonly now: () => number = Date.now,
    private readonly maxKeys: number = CEE_SEARCH_PROVENANCE_MAX
  ) {}
  private castSnapshot(subjectId: number, ids: readonly number[]): Float64Array {
    const previous = this.casts.get(subjectId);
    if (previous?.length === ids.length && previous.every((id, i) => id === ids[i]))
      return previous;
    const snapshot = Float64Array.from(ids);
    if (snapshot.length) this.casts.set(subjectId, snapshot);
    return snapshot;
  }
  note(
    connectionId: string,
    ids: readonly number[],
    scope: object = this,
    subjectId?: number
  ): void {
    const at = this.now();
    const owner = this.owners.get(scope) ?? Symbol();
    this.owners.set(scope, owner);
    const pages = this.recent.get(connectionId) ?? [];
    pages.unshift({
      owner,
      at,
      ids:
        subjectId === undefined
          ? ids.slice(0, CEE_SEARCH_RESULT_IDS_MAX)
          : this.castSnapshot(subjectId, ids),
    });
    let remaining = CEE_SEARCH_RESULT_IDS_MAX;
    let kept = 0;
    for (const page of pages) {
      if (at - page.at > CEE_SEARCH_REUSE_MS || kept >= CEE_SEARCH_PAGES_MAX) break;
      if (Array.isArray(page.ids)) {
        if (!remaining) continue;
        if (page.ids.length > remaining) page.ids.length = remaining;
        remaining -= page.ids.length;
      }
      pages[kept++] = page;
    }
    pages.length = kept;
    // 先摘掉旧条目：更新不占新名额，且 Map 的迭代序随之刷新为「最近一次检索」，淘汰的才是最久没动的。
    this.recent.delete(connectionId);
    while (this.recent.size >= this.maxKeys) {
      const oldest = this.recent.keys().next().value;
      if (oldest === undefined) break;
      this.recent.delete(oldest);
    }
    this.recent.set(connectionId, pages);
  }
  /** 只读，不消费：一次检索后连猜几个候选是正常玩法，不该被当成绕过。 */
  match(
    connectionId: string,
    characterId: number,
    scope: object = this
  ): { at: number | null; matched: boolean } {
    const owner = this.owners.get(scope);
    const now = this.now();
    let latest: number | null = null;
    for (const page of this.recent.get(connectionId) ?? []) {
      if (now - page.at > CEE_SEARCH_REUSE_MS) break;
      if (page.owner !== owner) continue;
      latest ??= page.at;
      if (page.ids.includes(characterId)) return { at: page.at, matched: true };
    }
    return { at: latest, matched: false };
  }
  forget(connectionId: string): void {
    this.recent.delete(connectionId);
  }
  get trackedConnections(): number {
    return this.recent.size;
  }
}

/** 从检索命令的返回值里取角色 ID；形状不符即视为没有候选，不参与判定。 */
export function ceeCharacterIdsOf(result: unknown): number[] {
  const results = (result as { results?: unknown } | undefined)?.results;
  if (!Array.isArray(results)) return [];
  return results
    .map((item) => (item as { id?: unknown } | undefined)?.id)
    .filter((id): id is number => typeof id === "number");
}

/** 通道证明换算成采集用的客户端类型：没有证明即网页接入。 */
export const ceeClientTypeOf = (proof?: ClientChannelProof): CEEGuessClientType =>
  proof?.clientType ?? "web";

// ==================== 特征与打分 ====================

/** 相邻猜测间隔的变异系数低于该值即视为「机器节奏」。人类手速长尾，CV 远大于 0.3。 */
export const CEE_CV_SUSPICIOUS = 0.1;
/** 至少几条猜测才谈得上节奏；两条以下的 CV 没有统计意义。 */
export const CEE_CV_MIN_SAMPLES = 4;
/** 无检索猜测占比达到该值即加分。记录有窗口与容量上限，不能单凭缺失判定作弊。 */
export const CEE_NO_SEARCH_RATIO_SUSPICIOUS = 0.8;
/** 至少几条猜测才谈得上「全部落空」；一两次可能只是翻了上一页的结果。 */
export const CEE_UNMATCHED_MIN_GUESSES = 3;

export interface CEEUnitFeatures {
  /** 相邻猜测间隔（毫秒）。 */
  intervals: number[];
  /** 间隔变异系数，样本不足为 `null`。 */
  cv: number | null;
  noSearchGuesses: number;
  /** 有检索记录、但留存候选中未找到本次角色 ID 的次数。 */
  unmatchedSearches: number;
  guesses: number;
  /** 首猜即中：人类极低，跨局偏高的脚本会命中这一条。 */
  firstGuessCorrect: boolean;
}

export interface CEESuspicion {
  score: number;
  reasons: string[];
  features: CEEUnitFeatures;
}

/** 按提交顺序的同一玩家（同一单位）猜测算特征。 */
export function ceeUnitFeatures(ordered: readonly CEEGuessSignal[]): CEEUnitFeatures {
  const intervals: number[] = [];
  for (let i = 1; i < ordered.length; i++)
    intervals.push(Math.max(0, ordered[i].createdAt - ordered[i - 1].createdAt));
  const mean = intervals.reduce((sum, value) => sum + value, 0) / (intervals.length || 1);
  let cv: number | null = null;
  if (intervals.length >= CEE_CV_MIN_SAMPLES - 1 && mean > 0) {
    const variance =
      intervals.reduce((sum, value) => sum + (value - mean) ** 2, 0) / intervals.length;
    cv = Math.sqrt(variance) / mean;
  }
  return {
    intervals,
    cv,
    guesses: ordered.length,
    noSearchGuesses: ordered.filter((signal) => signal.searchedAt === null).length,
    unmatchedSearches: ordered.filter(
      (signal) => signal.searchedAt !== null && !signal.searchMatched
    ).length,
    firstGuessCorrect: ordered[0]?.attempts === 1 && ordered[0].correct,
  };
}

/**
 * 规则打分：可解释优先，不做机器学习（样本量不够，也无法向被复核的人说明为什么）。
 * 分值只决定「进不进复核队列」，不决定任何处罚。
 */
export function scoreCEEAntiCheat(ordered: readonly CEEGuessSignal[]): CEESuspicion {
  const features = ceeUnitFeatures(ordered);
  const reasons: string[] = [];
  let score = 0;
  if (features.cv !== null && features.cv < CEE_CV_SUSPICIOUS) {
    score += 2;
    reasons.push(`节奏恒定（间隔变异系数 ${features.cv.toFixed(3)}）`);
  }
  if (
    features.guesses >= 3 &&
    features.noSearchGuesses / features.guesses >= CEE_NO_SEARCH_RATIO_SUSPICIOUS
  ) {
    score += 2;
    reasons.push(`未检索直接猜（${features.noSearchGuesses}/${features.guesses} 次）`);
  }
  if (features.firstGuessCorrect) {
    score += 1;
    reasons.push("首次猜测即命中");
  }
  if (
    features.guesses >= CEE_UNMATCHED_MIN_GUESSES &&
    features.unmatchedSearches === features.guesses
  ) {
    score += 2;
    reasons.push(`检索全部落空（候选里没有本次角色 ${features.unmatchedSearches} 次）`);
  }
  return { score, reasons, features };
}

/** 达到该分值进入人工复核队列。 */
export const CEE_REVIEW_SCORE_THRESHOLD = 3;
/** 一条猜测都没有的回合不产生复核条目。 */
export const CEE_REVIEW_MIN_GUESSES = 2;

export interface CEEAntiCheatReviewInput {
  roomId: string;
  roomCreatedAt: number;
  roundNumber: number;
  playerId: string;
  playerName: string;
  userId: string | null;
  clientType: CEEGuessClientType;
  recordedAt: number;
}

export interface CEEAntiCheatReview extends CEEAntiCheatReviewInput {
  score: number;
  reasons: string[];
  features: CEEUnitFeatures;
}

/**
 * 复核队列端口：写入即排队，任何处罚都由人在队列里决定。
 * 与对局记录同口径——落库失败只记日志，绝不影响对局本身。
 */
export interface CEEAntiCheatReviewQueue {
  add(review: CEEAntiCheatReview): void;
}

/** 复核条目状态：只有人能在后台改，任何代码路径都只写 `open`。词表与后台契约同一份。 */
export type CEEAntiCheatReviewStatus = AntiCheatReviewStatus;

/** 落库之后的一条条目：`id` 由存储产生，`status` 是人在后台给的处置结果。 */
export interface CEEAntiCheatReviewItem extends CEEAntiCheatReview {
  id: string;
  status: CEEAntiCheatReviewStatus;
}

/** 队列的查询条件：按处置状态与产生时间过滤，分页给后台用。 */
export interface CEEAntiCheatReviewQuery {
  status?: CEEAntiCheatReviewStatus;
  since?: number;
  limit?: number;
  offset?: number;
}

/**
 * 后台读队列的最小端口：分页查 + 按身份展开 + 改状态。与写端口分开，是因为除人在后台点之外，
 * 没有任何一条自动路径允许改状态。展开只接受队列里已有的条目 id，不提供「按昵称批量拉人」的查询口。
 */
export interface CEEAntiCheatReviewBoard {
  list(options?: CEEAntiCheatReviewQuery): Promise<{
    items: CEEAntiCheatReviewItem[];
    total: number;
  }>;
  /** 待人复核的条数，只计数不取条目，供后台概览提示。 */
  countOpen(): Promise<number>;
  /** 同身份近期条目的原始条目，供 `aggregateCEEAntiCheatReviews` 算均值。 */
  aggregateFor(itemId: string, since: number): Promise<CEEAntiCheatReviewItem[]>;
  setStatus(id: string, status: CEEAntiCheatReviewStatus): Promise<void>;
  /** 改状态前先确认条目真在：后台不接受「改了一个不存在的 id 也回成功」。 */
  exists(id: string): Promise<boolean>;
}

/**
 * 跨局聚合的身份口径：登录玩家认 `userId`（改昵称不换人），
 * 游客只能认昵称，且只与其它同昵称的游客条目比——不把昵称撞上登录账号的条目混进来。
 */
export interface CEEAntiCheatReviewIdentity {
  userId: string | null;
  playerName: string;
}

/** 判定两条条目是否同一身份；内存与 MySQL 两套实现共用，避免口径分叉。 */
export const ceeReviewIdentityMatches = (
  item: CEEAntiCheatReviewIdentity,
  identity: CEEAntiCheatReviewIdentity
): boolean =>
  identity.userId !== null
    ? item.userId === identity.userId
    : item.userId === null && item.playerName === identity.playerName;

/** 跨局聚合只回看这个窗口：一个月前的行为不该替今天说话。 */
export const CEE_ANTI_CHEAT_AGGREGATE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
/** 聚合最多读这么多条：一个人的条目本就少，封顶是防极端数据把后台查询拖长。 */
export const CEE_ANTI_CHEAT_AGGREGATE_MAX_ITEMS = 200;

export interface CEEAntiCheatReviewAggregate {
  /** 参与聚合的条目数（含正在看这一条）。 */
  rounds: number;
  /** 每个被记录回合的平均猜测次数，一位小数。 */
  avgGuesses: number;
  /** 首猜即中的回合数；与 `rounds` 一起读才是命中率。 */
  firstGuessHits: number;
  /** 平均间隔变异系数；一条都算不出时为 `null`。 */
  avgCv: number | null;
  /** 窗口内的最高分：看的是「有没有越来越像」，不是结论。 */
  maxScore: number;
}

/**
 * 同身份近期条目的均值口径。只做算术，不判定、不打分、不产任何动作，
 * 结论留给读这些数字的人。
 */
export const aggregateCEEAntiCheatReviews = (
  items: readonly CEEAntiCheatReviewItem[]
): CEEAntiCheatReviewAggregate => {
  const mean = (values: readonly number[]) =>
    values.reduce((total, value) => total + value, 0) / values.length;
  const cvs = items.map((item) => item.features.cv).filter((cv): cv is number => cv !== null);
  if (!items.length)
    return { rounds: 0, avgGuesses: 0, firstGuessHits: 0, avgCv: null, maxScore: 0 };
  return {
    rounds: items.length,
    avgGuesses: Math.round(mean(items.map((item) => item.features.guesses)) * 10) / 10,
    firstGuessHits: items.filter((item) => item.features.firstGuessCorrect).length,
    avgCv: cvs.length ? Math.round(mean(cvs) * 1000) / 1000 : null,
    maxScore: items.reduce((highest, item) => Math.max(highest, item.score), 0),
  };
};

export const NOOP_ANTI_CHEAT_REVIEW_QUEUE: CEEAntiCheatReviewQueue = { add() {} };

/** 本地与隔离测试用：留在内存里，写入与后台读断言打的是同一个数组（新条目在前，与队列口径一致）。 */
export class InMemoryAntiCheatReviewQueue
  implements CEEAntiCheatReviewQueue, CEEAntiCheatReviewBoard
{
  readonly reviews: CEEAntiCheatReviewItem[] = [];
  private counter = 0;
  add(review: CEEAntiCheatReview): void {
    this.counter += 1;
    this.reviews.unshift({ ...review, id: `mem_${this.counter}`, status: "open" });
  }
  async list(options: CEEAntiCheatReviewQuery = {}) {
    const filtered = this.reviews.filter(
      (item) =>
        (options.status === undefined || item.status === options.status) &&
        (options.since === undefined || item.recordedAt >= options.since)
    );
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    const offset = Math.max(options.offset ?? 0, 0);
    return { items: filtered.slice(offset, offset + limit), total: filtered.length };
  }
  async countOpen(): Promise<number> {
    return this.reviews.filter((item) => item.status === "open").length;
  }
  async aggregateFor(itemId: string, since: number): Promise<CEEAntiCheatReviewItem[]> {
    const base = this.reviews.find((item) => item.id === itemId);
    if (!base) return [];
    return this.reviews
      .filter((item) => item.recordedAt >= since && ceeReviewIdentityMatches(item, base))
      .slice(0, CEE_ANTI_CHEAT_AGGREGATE_MAX_ITEMS);
  }
  async setStatus(id: string, status: CEEAntiCheatReviewStatus): Promise<void> {
    const item = this.reviews.find((review) => review.id === id);
    if (item) item.status = status;
  }
  async exists(id: string): Promise<boolean> {
    return this.reviews.some((item) => item.id === id);
  }
}

/**
 * 按提交时的席位和账号共同分组。用户在同一席位切换账号后，各自的节奏不能拼成一条记录。
 * 玩家离场时仍保留原始归属，不用结算时的房间成员反推。
 */
export function ceeAntiCheatReviews(
  context: Omit<
    CEEAntiCheatReviewInput,
    "playerId" | "playerName" | "userId" | "clientType" | "recordedAt"
  > & { recordedAt: number },
  signals: readonly CEEGuessSignal[]
): CEEAntiCheatReview[] {
  const byIdentity = new Map<string, CEEGuessSignal[]>();
  for (const signal of signals) {
    const key = JSON.stringify([signal.playerId, signal.userId]);
    const held = byIdentity.get(key);
    if (held) held.push(signal);
    else byIdentity.set(key, [signal]);
  }
  const reviews: CEEAntiCheatReview[] = [];
  for (const ordered of byIdentity.values()) {
    if (ordered.length < CEE_REVIEW_MIN_GUESSES) continue;
    const { score, reasons, features } = scoreCEEAntiCheat(ordered);
    if (score < CEE_REVIEW_SCORE_THRESHOLD) continue;
    const { playerId, playerName, userId, clientType } = ordered[ordered.length - 1];
    reviews.push({
      ...context,
      playerId,
      playerName,
      userId,
      clientType,
      score,
      reasons,
      features,
    });
  }
  return reviews;
}
