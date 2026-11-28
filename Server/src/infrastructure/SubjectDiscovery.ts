import type { Database } from "bun:sqlite";
import {
  BANGUMI_DISCOVERY_REQUEST_TIMEOUT_MS,
  BANGUMI_DISCOVERY_TOTAL_BUDGET_MS,
} from "../config/Constants";
import type { BangumiSearchIndex } from "./BangumiSearchIndex";
import { subjectColumnsFromApi, type ApiSubject } from "./BangumiApiTypes";
import { BangumiUpstream } from "./BangumiUpstream";
import {
  fetchRelationDetails,
  fetchRelationLists,
  hasRelationMaterial,
  writeRelations,
  type FetchJson,
  type RelationDetails,
  type RelationLists,
} from "./SubjectRelations";

/**
 * 新条目发现：补上「两份 dump 之间新出的作品」。
 *
 * 没有它，搜索永远搜不到新番 —— 数据集是构建产物，下次构建之前不会自己更新。
 *
 * 为什么不用 `sort: "date"`：官方搜索的 sort 只接受白名单内的字段，传 date 会被直接拒绝。
 * 改用 `air_date` 过滤：只要「首播日期晚于上次同步日」的条目，结果集就是这段时间的新增。
 * 搜索结果最多翻到第 1000 条，一个窗口里全类型加起来远超这个数，所以按作品类型分开查，
 * 单类仍超上限时再按日期二分，直到每段都能取全。
 *
 * **裁剪规则同样适用**：既没有角色关联、也没有关联音乐的条目直接跳过 —— 与全量构建
 * 的判据保持一致，否则库里会慢慢长出一批永远用不到的条目。被裁掉的候选几天后再查一次
 * （角色常在开播前后才补上），不必每天都重查一遍。
 */

export interface DiscoveryOptions {
  db: Database;
  base: string;
  search?: BangumiSearchIndex;
  /** 上次同步到哪一天（YYYY-MM-DD）；缺省回看 30 天。 */
  since?: string;
  /** 单次最多带入多少条，防止上游异常时灌爆。 */
  limit?: number;
  /** 相邻候选之间的间隔：上游是公益服务，每日任务不该连续猛打。 */
  pauseMs?: number;
  fetcher?: typeof fetch;
  /** 已构造好的上游出站部件；注入后不再按 `fetcher` 另建，让各处出站共用冷却与限速时隙。 */
  upstream?: BangumiUpstream;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** 单次出站请求超时；缺省取常量。 */
  requestTimeoutMs?: number;
  /** 本次发现的总时间预算；缺省取常量。 */
  totalBudgetMs?: number;
  /**
   * 每部作品入库（事务提交）后立即回调：更新器据此把它登记为「刚刷新」。
   * 发现要跑好几分钟，等全部跑完再登记的话，中间的刷新轮次早已把新作品整条回源过一遍。
   */
  onImported?: (subjectId: number) => void;
}

export interface DiscoveryResult {
  window: string;
  candidates: number;
  added: number;
  /** 本次入库的作品编号。 */
  addedIds: number[];
  skipped: number;
  /** `skipped` 中近几天查过、当时被裁掉而本次没有回源的候选。 */
  deferred: number;
  failed: number;
  /** 失败作品的编号与原因（有上限）：运维靠它排查，光有计数说明不了为什么。 */
  failures: Array<{ id: number; message: string }>;
  /** 写搜索索引失败的原因：数据已落库，索引在下次启动按数量对账时重灌。 */
  indexError: string | null;
}

/** 失败样本只留前若干条：上游整体故障时几百条同样的原因没有信息量。 */
const MAX_FAILURE_SAMPLES = 20;

/** 出站请求的公共上下文：同一次发现共用的出站部件、地址与截止时间。 */
interface FetchContext {
  upstream: BangumiUpstream;
  base: string;
  requestTimeoutMs: number;
  /** 总预算的信号；与每个请求自己的超时合并，任何一个触发都中止。 */
  budget: AbortSignal;
}

const DAY_MS = 24 * 60 * 60 * 1_000;
/** 作品类型：书籍 / 动画 / 音乐 / 游戏 / 三次元。 */
const ALL_TYPES = [1, 2, 3, 4, 6];
/** 上游单页上限：`limit` 只认查询串，且超过 20 会被压回 20。 */
const SEARCH_PAGE_SIZE = 20;
/** 搜索最多翻到第 1000 条（再往后 `total` 照报，`data` 为空）。 */
const SEARCH_RESULT_CAP = 1_000;
/** 日期二分的深度上限：一天之内超过上限的情况不存在，深度只为防御异常响应。 */
const MAX_SPLIT_DEPTH = 10;
/** 开放区间（不设上界）超限时先切出一年：远期排期很稀，近端才密。 */
const OPEN_RANGE_SPLIT_DAYS = 365;
const DEFAULT_PAUSE_MS = 100;
/** 单次最多处理的候选：按类型拆开之后一个窗口约两千条，留出余量又能挡住上游异常。 */
const DEFAULT_LIMIT = 5_000;
/** 被裁掉的候选多久之后再查：角色与主题曲常在开播前后才陆续补上，但不必天天问。 */
const PRUNED_RECHECK_MS = 3 * DAY_MS;
/** 查过的记录保留多久：远超发现窗口的旧记录已经不会再成为候选。 */
const CHECK_RETENTION_MS = 90 * DAY_MS;

const ymd = (time: number) => new Date(time).toISOString().slice(0, 10);
const addDays = (date: string, days: number) =>
  ymd(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS);

export async function discoverNewSubjects(options: DiscoveryOptions): Promise<DiscoveryResult> {
  const now = options.now ?? Date.now;
  const since = options.since ?? ymd(now() - 30 * DAY_MS);
  const limit = options.limit ?? DEFAULT_LIMIT;
  const pauseMs = options.pauseMs ?? DEFAULT_PAUSE_MS;
  const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms));
  const context: FetchContext = {
    upstream:
      options.upstream ??
      new BangumiUpstream({ fetcher: options.fetcher, now: options.now, sleep: options.sleep }),
    base: options.base,
    requestTimeoutMs: options.requestTimeoutMs ?? BANGUMI_DISCOVERY_REQUEST_TIMEOUT_MS,
    budget: AbortSignal.timeout(options.totalBudgetMs ?? BANGUMI_DISCOVERY_TOTAL_BUDGET_MS),
  };
  const { db } = options;

  const candidates = await searchSince(context, since, limit);
  const result: DiscoveryResult = {
    window: since,
    candidates: candidates.length,
    added: 0,
    addedIds: [],
    skipped: 0,
    deferred: 0,
    failed: 0,
    failures: [],
    indexError: null,
  };
  if (!candidates.length) return result;

  const checks = new CheckLog(db, now);
  const known = new Set<number>(
    (db.query("SELECT id FROM subjects").all() as Array<{ id: number }>).map((row) =>
      Number(row.id)
    )
  );
  const recentlyChecked = checks.checkedSince(now() - PRUNED_RECHECK_MS);
  const fail = (id: number, error: unknown) => {
    result.failed += 1;
    if (result.failures.length < MAX_FAILURE_SAMPLES)
      result.failures.push({
        id,
        message: error instanceof Error ? error.message : String(error),
      });
  };
  const insertedCharacterIds: number[] = [];

  for (const subjectId of candidates) {
    // 已经在库里的不动：它们的评分/热度由日常刷新负责，这里只补「新」的。
    if (known.has(subjectId)) {
      result.skipped += 1;
      continue;
    }
    if (recentlyChecked.has(subjectId)) {
      result.skipped += 1;
      result.deferred += 1;
      continue;
    }
    if (context.budget.aborted) {
      fail(subjectId, new Error("超出本次发现的总时间预算，留待下次"));
      continue;
    }
    if (pauseMs > 0) await sleep(pauseMs);
    try {
      const characterIds = await importSubject(context, db, checks, subjectId);
      if (characterIds) {
        result.added += 1;
        result.addedIds.push(subjectId);
        insertedCharacterIds.push(...characterIds);
        options.onImported?.(subjectId);
      } else result.skipped += 1;
    } catch (error) {
      fail(subjectId, error);
    }
  }
  result.indexError = await indexImported(
    db,
    options.search,
    result.addedIds,
    insertedCharacterIds
  );
  return result;
}

/** 每个出站请求的时限与优先级：自身超时与整体预算任一触发都中止；发现是后台任务，冷却期内等待。 */
const requestLimits = (context: FetchContext) => ({
  timeoutMs: context.requestTimeoutMs,
  signal: context.budget,
  priority: "background" as const,
});

/** 一段搜索范围：一种作品类型、首播日期 `[from, to)`，不给 `to` 表示不设上界。 */
interface SearchRange {
  type: number;
  from: string;
  to?: string;
}

/** 按作品类型分开取全候选；同一编号只留一次，保持搜索给出的先后。 */
async function searchSince(context: FetchContext, since: string, limit: number): Promise<number[]> {
  const ids = new Set<number>();
  for (const type of ALL_TYPES) {
    if (ids.size >= limit) break;
    await collectRange(context, { type, from: since }, ids, limit, 0);
  }
  return [...ids].slice(0, limit);
}

/** 取一段范围的全部候选：超过翻页上限就按日期切开分别取，否则逐页翻到 `total`。 */
async function collectRange(
  context: FetchContext,
  range: SearchRange,
  ids: Set<number>,
  limit: number,
  depth: number
): Promise<void> {
  let page = await searchPage(context, range, 0);
  const split = page.total > SEARCH_RESULT_CAP && depth < MAX_SPLIT_DEPTH && splitPoint(range);
  if (split) {
    await collectRange(context, { ...range, to: split }, ids, limit, depth + 1);
    if (ids.size < limit)
      await collectRange(context, { ...range, from: split }, ids, limit, depth + 1);
    return;
  }
  // 翻页只看 total：实际页大小由上游决定，不能拿「不满一页」判断结束。
  const end = Math.min(page.total, SEARCH_RESULT_CAP);
  let offset = 0;
  for (;;) {
    for (const id of page.ids) {
      ids.add(id);
      if (ids.size >= limit) return;
    }
    offset += page.ids.length;
    if (!page.ids.length || offset >= end) return;
    page = await searchPage(context, range, offset);
  }
}

/** 范围的切分日期；只剩一天切不动时返回 undefined（只能取前 1000 条）。 */
function splitPoint(range: SearchRange): string | undefined {
  if (!range.to) return addDays(range.from, OPEN_RANGE_SPLIT_DAYS);
  const from = Date.parse(`${range.from}T00:00:00Z`);
  const to = Date.parse(`${range.to}T00:00:00Z`);
  const middle = ymd(from + Math.floor((to - from) / DAY_MS / 2) * DAY_MS);
  return middle > range.from ? middle : undefined;
}

async function searchPage(
  context: FetchContext,
  range: SearchRange,
  offset: number
): Promise<{ ids: number[]; total: number }> {
  const page = new URLSearchParams({ limit: String(SEARCH_PAGE_SIZE), offset: String(offset) });
  const airDate = [`>=${range.from}`, ...(range.to ? [`<${range.to}`] : [])];
  const response = await context.upstream.fetch(`${context.base}/v0/search/subjects?${page}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      keyword: "",
      filter: { air_date: airDate, type: [range.type] },
      sort: "heat",
    }),
    ...requestLimits(context),
  });
  // 搜索失败必须抛出：否则「上游挂了」和「这段时间没有新条目」在结果上一模一样。
  if (!response.ok) throw new Error(`新条目搜索失败：HTTP ${response.status}`);
  const body = (await response.json()) as { data?: Array<{ id: number }>; total?: number };
  return { ids: (body.data ?? []).map((item) => Number(item.id)), total: Number(body.total ?? 0) };
}

/**
 * 查过的候选：被裁掉（没角色也没音乐、拿不到或 nsfw）的作品记一笔，几天内不再回源。
 * 表建在数据集里，与它描述的数据同生共死；入库的作品从这里删掉。
 */
class CheckLog {
  constructor(
    private readonly db: Database,
    private readonly now: () => number
  ) {
    db.exec(
      "CREATE TABLE IF NOT EXISTS bangumi_discovery_checks (subject_id INTEGER PRIMARY KEY, checked_at INTEGER NOT NULL)"
    );
    db.query("DELETE FROM bangumi_discovery_checks WHERE checked_at < ?").run(
      now() - CHECK_RETENTION_MS
    );
  }

  checkedSince(time: number): Set<number> {
    return new Set(
      this.db
        .query<{ subject_id: number }, [number]>(
          "SELECT subject_id FROM bangumi_discovery_checks WHERE checked_at >= ?"
        )
        .all(time)
        .map((row) => Number(row.subject_id))
    );
  }

  pruned(subjectId: number): void {
    this.db
      .query(
        "INSERT INTO bangumi_discovery_checks (subject_id, checked_at) VALUES (?,?)" +
          " ON CONFLICT(subject_id) DO UPDATE SET checked_at = excluded.checked_at"
      )
      .run(subjectId, this.now());
  }

  imported(subjectId: number): void {
    this.db.query("DELETE FROM bangumi_discovery_checks WHERE subject_id = ?").run(subjectId);
  }
}

/**
 * 导入单个作品，分两个阶段：先把所有上游数据**抓齐**（只读库），再在**一个事务**里写入。
 * 抓取途中任何一次失败都整体放弃、库里不留任何东西，该作品下次发现仍是「未知」，会自然重试；
 * 若边抓边写，作品行先落库后角色抓取失败，它就会永远被当成「已有」而跳过，残缺且不可自愈。
 *
 * 先拉两张关联清单再决定要不要拉作品详情：多数候选会被裁掉，省下的是每条一次请求。
 * 返回新写入的角色编号；被裁掉的返回 null。
 */
async function importSubject(
  context: FetchContext,
  db: Database,
  checks: CheckLog,
  subjectId: number
): Promise<number[] | null> {
  const getJson = jsonFetcher(context);
  const lists = await fetchRelationLists(getJson, subjectId);
  if (!hasRelationMaterial(lists)) {
    checks.pruned(subjectId);
    return null;
  }
  const subject = await getJson<ApiSubject>(`/v0/subjects/${subjectId}`);
  // 合规：匿名拿到的条目 nsfw 恒为 false，这里再挡一道，防止上游行为变化。
  if (!subject || subject.nsfw) {
    checks.pruned(subjectId);
    return null;
  }
  const details = await fetchRelationDetails(getJson, db, subjectId, lists);
  return db.transaction(() => {
    const written = writeSubject(db, subjectId, subject, lists, details);
    checks.imported(subjectId);
    return written;
  })();
}

/** 写库阶段（在事务内同步执行）：作品、角色、关联一起落库；返回新写入的角色编号。 */
function writeSubject(
  db: Database,
  subjectId: number,
  subject: ApiSubject,
  lists: RelationLists,
  details: RelationDetails
): number[] {
  const columns = subjectColumnsFromApi(subject);
  const aliases = [columns.nameCn].filter(Boolean);

  db.query("INSERT OR REPLACE INTO subjects VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(
    subjectId,
    Number(subject.type ?? 0),
    columns.name,
    columns.nameCn,
    JSON.stringify(aliases),
    columns.infobox,
    columns.summary,
    columns.date,
    0,
    JSON.stringify(columns.tagNames),
    JSON.stringify(columns.rawTags),
    JSON.stringify(columns.metaTags),
    columns.score,
    columns.ratingCount,
    columns.heat,
    columns.rank,
    columns.image
  );
  return writeRelations(db, subjectId, lists, details).insertedCharacterIds;
}

/**
 * 新作品与新角色批量写进搜索索引。文档从刚落库的行构造，与整库重灌、更新器走同一份映射。
 * 索引失败不影响数据落库：返回原因写进摘要，下次启动按数量对账时整表重灌会补上。
 */
async function indexImported(
  db: Database,
  search: BangumiSearchIndex | undefined,
  subjectIds: number[],
  characterIds: number[]
): Promise<string | null> {
  if (!search || (!subjectIds.length && !characterIds.length)) return null;
  const subjectRow = db.query(
    "SELECT id,name,name_cn,aliases,tags,meta_tags,date,score,rating_count,heat,rank,type FROM subjects WHERE id=?"
  );
  const characterRow = db.query(
    "SELECT id,name,name_cn,aliases,comments,collects FROM characters WHERE id=?"
  );
  try {
    await search.updateSubjects(
      subjectIds.map((id) =>
        search.toSubjectDocument(subjectRow.get(id) as Record<string, unknown>)
      )
    );
    await search.updateCharacters(
      characterIds.map((id) =>
        search.toCharacterDocument(characterRow.get(id) as Record<string, unknown>)
      )
    );
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * 只有 404 算「条目不存在」。其余失败必须抛出：吞掉的话一次限流就会让角色列表变成空，
 * 作品被当成无角色裁掉，结果里还只记一条「跳过」。每个请求都带超时，挂起的连接卡不死整条任务。
 */
const jsonFetcher =
  (context: FetchContext): FetchJson =>
  async <T>(path: string): Promise<T | null> => {
    const response = await context.upstream.fetch(`${context.base}${path}`, {
      headers: { Accept: "application/json" },
      ...requestLimits(context),
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`上游请求失败：HTTP ${response.status}`);
    return (await response.json()) as T;
  };
