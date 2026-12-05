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
const CHARACTER_CURSOR_KEY = "character_scan_cursor";
const CHARACTER_MULTI_SUBJECT_KEY = "character_scan_multi_subject";
/**
 * 角色扫描首次回补的上限（上游每天新建两三百个角色）：基线之后建的角色要补，再往前就是基线本身。
 */
const MAX_CHARACTER_BACKFILL_IDS = 50_000;
/** 一千个编号里库中至少有这么多个角色，才算进了基线的连续区（基线之后补进来的角色很稀）。 */
const DENSE_BUCKET_MIN = 900;

const ymd = (time: number) => new Date(time).toISOString().slice(0, 10);

/** 编号扫描的进度存取：追到哪个编号、从哪里接着扫。 */
export interface IdCursor {
  target(): number | null;
  cursor(target: number): number;
  save(cursor: number): void;
}

const ensureStateTable = (db: Database) =>
  db.exec(
    "CREATE TABLE IF NOT EXISTS bangumi_discovery_state (key TEXT PRIMARY KEY, value INTEGER NOT NULL)"
  );

const readState = (db: Database, key: string): number | null => {
  const row = db
    .query<{ value: number }, [string]>("SELECT value FROM bangumi_discovery_state WHERE key = ?")
    .get(key);
  return row ? Number(row.value) : null;
};

const writeState = (db: Database, key: string, value: number) =>
  db
    .query("INSERT OR REPLACE INTO bangumi_discovery_state (key, value) VALUES (?,?)")
    .run(key, value);

export class DiscoveryIdScan implements IdCursor {
  constructor(
    private readonly db: Database,
    private readonly now: () => number
  ) {
    ensureStateTable(db);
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
    const stored = readState(this.db, CURSOR_KEY);
    if (stored !== null) return stored;
    const start = this.initialCursor();
    return start > 0 ? Math.max(start, target - MAX_BACKFILL_IDS) : target;
  }

  save(cursor: number): void {
    writeState(this.db, CURSOR_KEY, cursor);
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

/**
 * 新角色的编号扫描进度：角色编号同样按建档顺序递增，往上扫一遍新建角色，就能顺着它找到
 * 「入库之后才补角色」的作品——老作品不在更新器核对关联的窗口里，没有角色的老条目也不在
 * 首播窗口与作品编号扫描的范围里。
 *
 * 目标取库里最大的角色编号：近期作品的新角色由更新器与发现及时写进库里，它就是不发请求能拿到的
 * 前沿。扫描只看库里还没有的角色，已在库里的编号不回源。
 */
export class CharacterIdScan implements IdCursor {
  private multiSubjectId: number | null;

  constructor(private readonly db: Database) {
    ensureStateTable(db);
    this.multiSubjectId = readState(db, CHARACTER_MULTI_SUBJECT_KEY);
  }

  /** 多作品分别提交；记下开始处理的角色，即使第一部已把角色写入库，重试仍要查完其余作品。 */
  beginMultiSubject(id: number): void {
    if (this.multiSubjectId === id) return;
    writeState(this.db, CHARACTER_MULTI_SUBJECT_KEY, id);
    this.multiSubjectId = id;
  }

  isMultiSubjectInProgress(id: number): boolean {
    return this.multiSubjectId === id;
  }

  target(): number | null {
    const row = this.db
      .query<{ target: number | null }, []>("SELECT max(id) AS target FROM characters")
      .get();
    return row?.target ?? null;
  }

  /**
   * 已扫过的最大编号。首次使用时从基线连续区的末端起扫：基线是整份 dump，编号几乎连续；之后
   * 由更新器与发现补进来的角色很稀。回补跨度内找不到连续区（库很小，或基线太老）就从目标起扫。
   */
  cursor(target: number): number {
    const stored = readState(this.db, CHARACTER_CURSOR_KEY);
    // 正常完成后游标已越过标记；进程中断时从标记处重查，各作品的写入可重放。
    if (this.multiSubjectId !== null && (stored === null || stored < this.multiSubjectId)) {
      return this.multiSubjectId - 1;
    }
    if (stored !== null) return stored;
    const row = this.db
      .query<{ start: number | null }, [number, number]>(
        "SELECT max(last) AS start FROM (SELECT max(id) AS last, count(*) AS n FROM characters" +
          " WHERE id > ? GROUP BY id / 1000) WHERE n >= ?"
      )
      .get(target - MAX_CHARACTER_BACKFILL_IDS, DENSE_BUCKET_MIN);
    return row?.start ?? target;
  }

  save(cursor: number): void {
    writeState(this.db, CHARACTER_CURSOR_KEY, cursor);
  }
}
