import type { Database } from "bun:sqlite";

/**
 * 新条目发现的编号扫描进度：游标与「前沿」观测都存在数据集里，与它描述的数据同生共死
 * （换基线时一并重置，从新基线重新起算）。
 *
 * 首播窗口搜不到「新建但首播日期早于窗口」的作品（补录的老番、老游戏），而条目编号按建档顺序
 * 递增，所以按编号往上扫一遍新建条目就能补上。扫到哪里由游标记录；扫到多高由「前沿」决定：
 * 前沿取每天首播窗口搜索结果里的最大编号（那一刻已经存在的条目），扫描只追到几天前观测到的
 * 前沿，给刚建档的条目留出补角色与曲目的时间，也不必猜编号空洞后面还有没有条目。
 */

const DAY_MS = 24 * 60 * 60 * 1_000;
/** 扫描落后前沿多久：角色与曲目常在建档之后陆续补上，晚几天再看，少裁掉一些真条目。 */
const SCAN_LAG_MS = 3 * DAY_MS;
/** 前沿观测保留多久：只需要覆盖扫描落后的那几天，多留一些防每日任务偶尔断档。 */
const FRONTIER_RETENTION_MS = 30 * DAY_MS;
/**
 * 首次扫描从哪里起：基线里「首播早于基线启用前这么久、或日期未定」的作品中的最大编号。
 * 首播窗口发现的作品首播都晚于（启用时刻 − 窗口），比窗口多留一倍余量，把它们排除在外，
 * 剩下的最大编号就接近 dump 时的建档前沿；起点偏低只会多扫一些已在库里的编号，不发请求。
 */
const BACKFILL_MARGIN_MS = 60 * DAY_MS;
/** 首次扫描最多回补多少个编号（上游每天新建约一千条）：基线异常时不至于从头扫全站。 */
const MAX_BACKFILL_IDS = 100_000;
const CURSOR_KEY = "id_scan_cursor";

const ymd = (time: number) => new Date(time).toISOString().slice(0, 10);

export class DiscoveryIdScan {
  constructor(
    private readonly db: Database,
    private readonly now: () => number
  ) {
    db.exec(
      "CREATE TABLE IF NOT EXISTS bangumi_discovery_state (key TEXT PRIMARY KEY, value INTEGER NOT NULL)"
    );
    db.exec(
      "CREATE TABLE IF NOT EXISTS bangumi_discovery_frontiers (observed_at INTEGER PRIMARY KEY, max_id INTEGER NOT NULL)"
    );
    db.query("DELETE FROM bangumi_discovery_frontiers WHERE observed_at < ?").run(
      now() - FRONTIER_RETENTION_MS
    );
  }

  /** 记下此刻观测到的前沿（首播窗口搜索结果里的最大编号）。 */
  observe(maxId: number): void {
    if (!Number.isInteger(maxId) || maxId <= 0) return;
    this.db
      .query(
        "INSERT OR REPLACE INTO bangumi_discovery_frontiers (observed_at, max_id) VALUES (?,?)"
      )
      .run(this.now(), maxId);
  }

  /** 本次扫描追到哪个编号；还没有足够早的观测时返回 null（部署后头几天不扫）。 */
  target(): number | null {
    const row = this.db
      .query<{ target: number | null }, [number]>(
        "SELECT max(max_id) AS target FROM bangumi_discovery_frontiers WHERE observed_at <= ?"
      )
      .get(this.now() - SCAN_LAG_MS);
    return row?.target ?? null;
  }

  /**
   * 已扫过的最大编号。首次使用时按基线推算起点（见 `BACKFILL_MARGIN_MS`），回补跨度有上限；
   * 推算不出（库是空的）就从本次目标起扫，不回补。
   */
  cursor(target: number): number {
    const row = this.db
      .query<{ value: number }, [string]>("SELECT value FROM bangumi_discovery_state WHERE key = ?")
      .get(CURSOR_KEY);
    if (row) return Number(row.value);
    const start = this.initialCursor();
    return start > 0 ? Math.max(start, target - MAX_BACKFILL_IDS) : target;
  }

  save(cursor: number): void {
    this.db
      .query("INSERT OR REPLACE INTO bangumi_discovery_state (key, value) VALUES (?,?)")
      .run(CURSOR_KEY, cursor);
  }

  private initialCursor(): number {
    const cutoff = ymd(this.baselineAt() - BACKFILL_MARGIN_MS);
    const row = this.db
      .query<{ start: number | null }, [string]>(
        "SELECT max(id) AS start FROM subjects WHERE date = '' OR date < ?"
      )
      .get(cutoff);
    return Number(row?.start ?? 0);
  }

  /** 基线启用时刻：更新器首次登记基线（tier = -1）的时间；没有更新器状态表时按此刻算。 */
  private baselineAt(): number {
    const table = this.db
      .query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bangumi_refresh'")
      .get();
    if (!table) return this.now();
    const row = this.db
      .query<{ first: number | null }, []>(
        "SELECT min(refreshed_at) AS first FROM bangumi_refresh WHERE tier < 0"
      )
      .get();
    return row?.first ?? this.now();
  }
}
