import type { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { BANGUMI_DISCOVERY_CONCURRENCY } from "../../config/Constants";
import { isAppError } from "../../domain/Errors";
import type { ApiCharacter } from "../BangumiApiTypes";
import type { FetchJson } from "../SubjectRelations";
import {
  ensureCharacterRelations,
  refreshCharacterVoices,
  refreshCharacterWorks,
} from "./CharacterRelations";
import { DAY_MS } from "./RefreshPlanner";
import type { UpdaterReport } from "./UpdaterReport";

const BATCH_SIZE = 48;
const IDLE_MS = 60_000;
const COLD_CHARACTERS = 8;
const RECHECK_MS = 30 * DAY_MS;
const HOT_RECHECK_MS = 2 * DAY_MS;
const TOUCHED_LIMIT = 512;
const CONFIRM_MS = 5 * 60_000;
const KINDS = ["subject", "works", "voices", "profile"] as const;
type Kind = (typeof KINDS)[number];
type Job = { kind: Kind; id: number; failures: number };
type Outcome = "ok" | "missing" | "confirm";

export interface CharacterCatalogOptions {
  db: Database;
  getJson: FetchJson;
  /** 仅在上游实际重定向时返回新编号的详情。 */
  redirectedProfile?: (id: number) => Promise<ApiCharacter | null>;
  report: UpdaterReport;
  now: () => number;
  paused: () => boolean;
  refreshSubject: (id: number) => Promise<boolean>;
  acceptProfile: (id: number, value: ApiCharacter) => Promise<void>;
  checklistPath?: string;
}

/** 可选的离线差异清单只允许任务种类和公开编号。清单无权直接写入任何标签、作品或角色值。 */
function checklist(path: string): { digest: string; jobs: [Kind, number][] } {
  if (statSync(path).size > 2 * 1024 * 1024) throw new Error("核对清单过大");
  const bytes = readFileSync(path);
  const jobs: unknown = JSON.parse(bytes.toString("utf8"));
  if (
    !Array.isArray(jobs) ||
    !jobs.length ||
    jobs.length > 50_000 ||
    !jobs.every(
      (row) =>
        Array.isArray(row) &&
        row.length === 2 &&
        KINDS.includes(row[0]) &&
        Number.isSafeInteger(row[1]) &&
        row[1] > 0
    )
  )
    throw new Error("核对清单格式无效");
  return {
    digest: createHash("sha256").update(bytes).digest("hex"),
    jobs: jobs as [Kind, number][],
  };
}

/**
 * 角色侧维护独立于作品日期。玩家用过的编号只进内存候选，查询路径不联网。
 * 定时轮询与其它后台任务共用上游时隙和冷却，待办、退避与游标随库备份。
 */
export class CharacterCatalogSync {
  private readonly db: Database;
  private readonly touched = new Set<number>();
  private readonly touchedCasts = new Set<number>();
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = true;
  private active?: Promise<void>;

  constructor(private readonly options: CharacterCatalogOptions) {
    this.db = options.db;
    ensureCharacterRelations(this.db);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS cee_catalog_jobs (
        kind TEXT NOT NULL, id INTEGER NOT NULL, due INTEGER NOT NULL,
        failures INTEGER NOT NULL DEFAULT 0, checked_at INTEGER, outcome TEXT,
        PRIMARY KEY(kind,id)
      );
      CREATE INDEX IF NOT EXISTS cee_catalog_due ON cee_catalog_jobs(due);
      CREATE TABLE IF NOT EXISTS cee_catalog_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
    const path = options.checklistPath;
    if (path && existsSync(path)) {
      try {
        this.loadChecklist(path);
      } catch (error) {
        options.report.problem(
          "catalogFailed",
          `读取核对清单失败：${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
  }

  private loadChecklist(path: string): void {
    const { digest, jobs } = checklist(path);
    const key = "list:" + digest;
    if (this.db.query("SELECT 1 FROM cee_catalog_state WHERE key=?").get(key)) return;
    this.db.transaction(() => {
      const insert = this.db.query(`INSERT INTO cee_catalog_jobs(kind,id,due) VALUES (?,?,0)
        ON CONFLICT(kind,id) DO UPDATE SET due=0,failures=0`);
      for (const [kind, id] of jobs) insert.run(kind, id);
      this.db.query("INSERT INTO cee_catalog_state VALUES (?,?)").run(key, String(jobs.length));
    })();
  }

  private enqueue(kind: Kind, id: number, urgent = false): void {
    // 已用过的角色优先于批量核对。已有失败退避或缩短待确认的任务不提前。
    if (urgent) {
      this.db
        .query(
          `INSERT INTO cee_catalog_jobs(kind,id,due) VALUES (?,?,-1)
          ON CONFLICT(kind,id) DO UPDATE SET due=-1
          WHERE outcome IS NULL OR (outcome='ok' AND checked_at<=?)`
        )
        .run(kind, id, this.options.now() - HOT_RECHECK_MS);
      return;
    }
    this.db
      .query("INSERT OR IGNORE INTO cee_catalog_jobs(kind,id,due) VALUES (?,?,0)")
      .run(kind, id);
  }

  requestCharacter(id: number): void {
    if (Number.isSafeInteger(id) && id > 0 && this.touched.size < TOUCHED_LIMIT)
      this.touched.add(id);
  }

  /** 老游戏等作品的常规刷新只取详情。打开名册后按作品核对一次，不逐人入队。 */
  requestCast(subjectId: number): void {
    if (Number.isSafeInteger(subjectId) && subjectId > 0 && this.touchedCasts.size < TOUCHED_LIMIT)
      this.touchedCasts.add(subjectId);
  }

  private admitTouched(): void {
    if (!this.touched.size && !this.touchedCasts.size) return;
    this.db.transaction(() => {
      for (const id of this.touched) {
        this.enqueue("works", id, true);
        this.enqueue("voices", id, true);
        this.enqueue("profile", id, true);
      }
      for (const id of this.touchedCasts) this.enqueue("subject", id, true);
    })();
    this.touched.clear();
    this.touchedCasts.clear();
  }

  private admitCold(): void {
    // 每个空闲轮次顺序补一小批冷门角色。已核对过的角色由自己的到期时间接管。
    const cursor = this.db
      .query<{ value: string }, []>("SELECT value FROM cee_catalog_state WHERE key='cursor'")
      .get();
    const cold = this.db
      .query<{ id: number }, [number, number]>(
        "SELECT id FROM characters WHERE id>? ORDER BY id LIMIT ?"
      )
      .all(Number(cursor?.value ?? 0), COLD_CHARACTERS);
    this.db.transaction(() => {
      for (const { id } of cold) {
        this.enqueue("works", id);
        this.enqueue("voices", id);
        this.enqueue("profile", id);
      }
      if (cold.length || cursor?.value !== "0")
        this.db
          .query("INSERT OR REPLACE INTO cee_catalog_state VALUES ('cursor',?)")
          .run(String(cold.at(-1)?.id ?? 0));
    })();
  }

  private async refresh({ kind, id }: Job): Promise<Outcome> {
    const { getJson, refreshSubject, acceptProfile, now } = this.options;
    if (kind === "subject") return (await refreshSubject(id)) ? "ok" : "missing";
    if (!this.db.query("SELECT 1 FROM characters WHERE id=?").get(id)) return "missing";
    if (kind === "voices") return refreshCharacterVoices(this.db, getJson, id, now());
    if (kind === "works")
      return refreshCharacterWorks(
        this.db,
        getJson,
        id,
        (subjectId) => this.enqueue("subject", subjectId, true),
        now(),
        this.options.redirectedProfile
      );
    const data = await getJson<ApiCharacter>(`/v0/characters/${id}`);
    if (!data) return "missing";
    if (
      data.id !== id &&
      data.id &&
      data.id > 0 &&
      data.name?.trim() &&
      (await this.options.redirectedProfile?.(id))?.id === data.id
    ) {
      this.enqueue("works", id, true);
      return "missing";
    }
    if (data.id !== id || !data.name?.trim()) throw new Error("角色详情编号或名称无效");
    await acceptProfile(id, data);
    return "ok";
  }

  private async runOne(job: Job, cancelled: () => boolean): Promise<boolean> {
    const { report, now } = this.options;
    try {
      const outcome = await this.refresh(job);
      const delay =
        outcome === "confirm" ? CONFIRM_MS : outcome === "missing" ? 3 * DAY_MS : RECHECK_MS;
      this.db
        .query(
          `UPDATE cee_catalog_jobs SET due=?,checked_at=?,outcome=?,failures=0 WHERE kind=? AND id=?`
        )
        .run(now() + delay, now(), outcome, job.kind, job.id);
      report.count("catalogChecked");
      return true;
    } catch (error) {
      if (cancelled()) return false;
      if (isAppError(error) && error.code === "BANGUMI_RATE_LIMITED") {
        report.count("rateLimited");
        return false;
      }
      const delay = Math.min(DAY_MS, 60_000 * 2 ** Math.min(11, job.failures));
      this.db
        .query(
          "UPDATE cee_catalog_jobs SET due=?,failures=failures+1,outcome='error' WHERE kind=? AND id=?"
        )
        .run(now() + delay, job.kind, job.id);
      report.problem(
        "catalogFailed",
        `${job.kind} ${job.id}：${error instanceof Error ? error.message : String(error)}`
      );
      return false;
    }
  }

  /** 满批仍有积压时稍后续跑。失败、暂停及到期量不高时均不紧密轮询。 */
  async runBatch(cancelled: () => boolean = () => false): Promise<boolean> {
    if (this.options.paused() || cancelled()) return false;
    this.admitTouched();
    const select = () =>
      this.db
        .query<Job, [number, number]>(
          "SELECT kind,id,failures FROM cee_catalog_jobs WHERE due<=? ORDER BY due,rowid LIMIT ?"
        )
        .all(this.options.now(), BATCH_SIZE);
    let jobs = select();
    if (jobs.length < BATCH_SIZE) {
      this.admitCold();
      jobs = select();
    }
    let cursor = 0;
    let errors = 0;
    const drain = async () => {
      while (cursor < jobs.length && !this.options.paused() && !cancelled() && errors < 5) {
        const job = jobs[cursor++]!;
        if (!(await this.runOne(job, cancelled))) errors++;
      }
    };
    const results = await Promise.allSettled(
      Array.from({ length: BANGUMI_DISCOVERY_CONCURRENCY }, drain)
    );
    for (const result of results) if (result.status === "rejected") throw result.reason;
    return cursor === BATCH_SIZE && errors < 5;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.schedule(1_000);
  }

  private schedule(delay: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.active = this.runBatch(() => this.stopped)
        .then((more) => this.schedule(more ? 1_000 : IDLE_MS))
        .catch((error: unknown) => {
          this.options.report.problem(
            "catalogFailed",
            error instanceof Error ? error.message : String(error)
          );
          this.schedule(IDLE_MS);
        });
    }, delay);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.active;
  }
}
