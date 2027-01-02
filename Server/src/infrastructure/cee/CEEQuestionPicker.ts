import { ceeRelations } from "./CEEAppearanceAccess";
import type { Database } from "bun:sqlite";
import { Value } from "@sinclair/typebox/value";
import { AppError } from "../../domain/Errors";
import { fitsCEETournamentAnswerPopularity } from "../../domain/tournament/CEETournamentAnswerPopularity";
import type { CEETournamentAnswerPopularity } from "../../shared/CEETournamentRules";
import type { CEERankedCandidate } from "../../domain/CEERankedSolver";
import type { CEECharacterView, CEESettings } from "../../shared/CEE";
import { CEESettingsSchema } from "../../shared/CEESettings";
import { SUBJECT_YEAR_BOUNDS } from "../../shared/SettingBounds";
import type { CEEEnrichment } from "../CEEEnrichment";
import { resolveCEESubjectTypes } from "../CEECharacterDerivation";
import { ceeCharacterPopularity, type CEEContext, type CharacterRow } from "./Rows";
import type { CEERawCharacterReader } from "./CEERawCharacterReader";
import { ceeSubjects } from "./CEESubjectAccess";

/** 铺开排位题库时每处理这么多角色让出一次事件循环。 */
const RANKED_YIELD_EVERY = 50;
const MAX_LEADS = 2000;

/** 出题随机落点：把 `[0,1)` 的随机数折算成某个集合的下标（越界夹到端点）。 */
type SubjectRoll = (size: number) => number;
type QuestionScope = CEESettings & { readonly answerPopularity?: CEETournamentAnswerPopularity };

/** 只有整个范围都不可用时才报告原因，不能在遇到第一部空作品时中断。 */
interface RejectedSubjects {
  unavailable?: boolean;
  noCharacter?: boolean;
  popularity?: boolean;
  tooLarge?: boolean;
}

function noQuestion(rejected: RejectedSubjects): never {
  if (rejected.popularity)
    throw new AppError("CEE_NO_CHARACTER", "所选题库没有符合人气区间的角色，请调整出题范围");
  if (rejected.tooLarge)
    throw new AppError("CEE_SUBJECT_TOO_LARGE", "作品主角数量过多，请调整出题范围");
  if (rejected.noCharacter)
    throw new AppError("CEE_NO_CHARACTER", "所选范围内没有符合条件的本地角色，请调整出题范围");
  if (rejected.unavailable)
    throw new AppError("CEE_SUBJECT_NOT_FOUND", "指定作品不在本地可用数据集中");
  throw new AppError("CEE_NO_SUBJECT", "选不到符合条件的作品，请调整范围");
}

/** 原版房的设置可能未经本地协议校验。限制每次建池的工作量，避免负数 LIMIT 读完整张表。 */
function checkPoolSize(settings: CEESettings): void {
  const bounds = CEESettingsSchema.properties;
  if (
    (!settings.useIndex &&
      settings.topNSubjects !== 0 &&
      !Value.Check(bounds.topNSubjects, settings.topNSubjects)) ||
    (!settings.mainCharacterOnly && !Value.Check(bounds.characterNum, settings.characterNum)) ||
    !Value.Check(bounds.addedSubjects, settings.addedSubjects)
  )
    throw new AppError("INVALID_SETTINGS", "作品或候选角色数量超出出题范围");
}

/** Galgame 条目名本身就是标签，直接锁定这一档；其余只剔除平台类目噪音标签。 */
const subjectMetaTags = (metaTags: string[]): string[] =>
  metaTags[0] === "Galgame"
    ? ["Galgame"]
    : metaTags.filter((tag) => tag && !["游戏", "书籍", "三次元", "全部"].includes(tag));

/** 出题抽样与排位题库：先选作品、再选角色；热度池 SQL 只写一份，抽取与排位共用。 */
export class CEEQuestionPicker {
  private readonly db: Database;
  private readonly enrichment: CEEEnrichment;
  private readonly now: () => number;
  private readonly reader: CEERawCharacterReader;

  constructor(ctx: CEEContext, reader: CEERawCharacterReader) {
    this.db = ctx.db;
    this.enrichment = ctx.enrichment;
    this.now = ctx.now;
    this.reader = reader;
  }

  async chooseRandomCharacter(
    settings: CEESettings,
    random = Math.random,
    answerPopularity?: CEETournamentAnswerPopularity
  ): Promise<CEECharacterView> {
    checkPoolSize(settings);
    const scope = { ...settings, answerPopularity };
    const roll = (size: number) => Math.min(size - 1, Math.max(0, Math.floor(random() * size)));
    // 整次抽取使用同一份题库快照，避免每查一部作品都重新获取文件读锁。
    const candidates = this.db.transaction(() =>
      settings.useIndex
        ? this.pickSubjectFromDirectory(scope, roll)
        : this.pickSubjectByYearRange(scope, roll)
    )();
    return this.reader.getCharacter(candidates[roll(candidates.length)], settings);
  }

  /** 目录快照和手动追加均须复核本地可用性，保持原顺序与重复项的权重。 */
  private explicitSubjects(ids: number[], settings: QuestionScope, rejected: RejectedSubjects) {
    if (!ids.length) return [];
    const rows = this.db
      .query<{ id: number }, [string]>(
        `SELECT s.id FROM json_each(?) j JOIN ${ceeSubjects(this.db)} s ON s.id=j.value
         ORDER BY j.key`
      )
      .all(JSON.stringify(ids));
    if (rows.length < ids.length) rejected.unavailable = true;
    return this.availableSubjects(
      rows.map((row) => row.id),
      settings,
      rejected
    );
  }

  private pickSubjectFromDirectory(settings: QuestionScope, roll: SubjectRoll): number[] {
    const directory = settings.indexId ? this.enrichment.getDirectory(settings.indexId) : undefined;
    if (!directory) throw new AppError("CEE_DIRECTORY_NOT_IMPORTED", "请先导入目录再开始游戏");
    const ids = [...directory.subjectIds, ...settings.addedSubjects];
    if (!ids.length) throw new AppError("CEE_NO_SUBJECT", "目录中没有本地可用作品");
    const rejected: RejectedSubjects = {};
    const pool = this.explicitSubjects(ids, settings, rejected);
    if (!pool.length) return noQuestion(rejected);
    return pool[roll(pool.length)];
  }

  /**
   * 年榜按随机顺序、不放回地检查年份。第一个有题的年份在所有有题年份间等概率，
   * 不受各年作品数影响，通常也只需查一个年份。追加作品仍按原榜位总数独立混入。
   */
  private pickSubjectByYearRange(settings: QuestionScope, roll: SubjectRoll): number[] {
    const currentYear = new Date(this.now()).getUTCFullYear();
    const startYear = Math.max(SUBJECT_YEAR_BOUNDS.min, settings.startYear);
    const endYear = Math.min(currentYear, SUBJECT_YEAR_BOUNDS.max, settings.endYear);
    const rejected: RejectedSubjects = {};
    const added = this.explicitSubjects(settings.addedSubjects, settings, rejected);
    if (endYear < startYear) {
      // 合法的未来年份没有热度榜，但显式追加的作品不受榜单年份限制。
      if (settings.startYear > settings.endYear || !settings.addedSubjects.length)
        throw new AppError("CEE_NO_SUBJECT", "年份范围内没有已上映作品");
      return added.length ? added[roll(added.length)] : noQuestion(rejected);
    }
    const count = settings.useSubjectPerYear ? endYear - startYear + 1 : 1;
    const years = Array.from({ length: count }, (_, i) => startYear + i);
    const baseCount = settings.topNSubjects * count;
    let yearIndex = settings.useSubjectPerYear ? roll(count) : 0;
    if (baseCount === 0 && !added.length) return noQuestion(rejected);
    const index = roll(baseCount + added.length);
    if (index >= baseCount) return added[index - baseCount];
    while (years.length) {
      const [year] = years.splice(yearIndex, 1);
      const ids = this.heatPoolSubjectIds(settings, year, endYear);
      const pool = this.availableSubjects(ids, settings, rejected);
      if (pool.length) {
        const position =
          !settings.useSubjectPerYear && index < pool.length ? index : roll(pool.length);
        return pool[position];
      }
      if (years.length) yearIndex = roll(years.length);
    }
    if (added.length) return added[roll(added.length)];
    return noQuestion(rejected);
  }

  /**
   * 按标签与年份窗口取热度榜候选作品编号（热度降序、同热度按编号升序）。
   *
   * 抽取与排位题库共用这一条口径：排位要把整档作品铺开算权重，若另写一份 SQL，
   * 两边的「哪些作品算主角作品」迟早会分叉。
   */
  private heatPoolSubjectIds(settings: CEESettings, year: number, endYear: number): number[] {
    const types = resolveCEESubjectTypes(settings.metaTags);
    const tags = subjectMetaTags(settings.metaTags);
    const endDate = `${settings.useSubjectPerYear ? year + 1 : endYear + 1}-01-01`;
    const rows = this.db
      .query(
        `SELECT s.id FROM ${ceeSubjects(this.db)} s WHERE s.type IN (${types.map(() => "?").join(",")})
      AND s.date>=? AND s.date<? AND s.date<=?
      ${tags.map(() => "AND EXISTS(SELECT 1 FROM json_each(s.meta_tags) WHERE value=?)").join(" ")}
      ORDER BY s.heat DESC,s.id LIMIT ?`
      )
      .all(
        ...types,
        `${year}-01-01`,
        endDate,
        new Date(this.now()).toISOString().slice(0, 10),
        ...tags,
        settings.topNSubjects
      ) as { id: number }[];
    return rows.map((row) => row.id);
  }

  /** 热度榜必须先截断再剔除不可出题作品；保留每部作品独立的角色列表，避免角色多的作品占优。 */
  private availableSubjects(
    ids: number[],
    settings: QuestionScope,
    rejected: RejectedSubjects
  ): number[][] {
    const pool: number[][] = [];
    for (const id of ids) {
      const candidates = this.subjectCharacterIds(id, settings);
      if (!candidates.length) rejected.noCharacter = true;
      else if (candidates.length > MAX_LEADS) rejected.tooLarge = true;
      else pool.push(candidates);
    }
    const range = settings.answerPopularity;
    if (!pool.length || !range || (range.min === null && range.max === null)) return pool;
    const eligible = this.eligibleByPopularity(pool, range);
    if (!eligible.length) rejected.popularity = true;
    return eligible;
  }

  /** 先截断作品和角色，再按人气过滤。不能从名额以外补人，也不能改变多次入池的权重。 */
  private eligibleByPopularity(pool: number[][], range: CEETournamentAnswerPopularity) {
    const ids = JSON.stringify([...new Set(pool.flat())]);
    const overrides = this.enrichment.readPopularityOverrides(ids);
    const rows = this.db
      .query<Pick<CharacterRow, "id" | "collects" | "comments">, [string]>(
        "SELECT id, collects, comments FROM characters WHERE id IN (SELECT value FROM json_each(?))"
      )
      .all(ids);
    const eligible = new Set<number>();
    for (const row of rows) {
      if (
        fitsCEETournamentAnswerPopularity(ceeCharacterPopularity(row, overrides.get(row.id)), range)
      )
        eligible.add(row.id);
    }
    return pool.map((ids) => ids.filter((id) => eligible.has(id))).filter((ids) => ids.length);
  }

  /** 主角模式多取一位以识别超限作品；主配角模式只在设置指定的前几位里抽。 */
  private subjectCharacterIds(subjectId: number, settings: CEESettings): number[] {
    const relation = settings.mainCharacterOnly ? "r.relation_type=1" : "r.relation_type IN (1,2)";
    return (
      this.db
        .query(
          `SELECT c.id FROM ${ceeRelations(this.db)} r JOIN characters c ON c.id=r.character_id
        WHERE r.subject_id=? AND ${relation} ORDER BY r.relation_order,c.id LIMIT ?`
        )
        .all(subjectId, settings.mainCharacterOnly ? MAX_LEADS + 1 : settings.characterNum) as {
        id: number;
      }[]
    ).map((row) => row.id);
  }

  /**
   * 排位题库：把固定参数档下的全部主角铺开，并给出每位角色被抽为答案的先验权重。
   *
   * 权重口径与抽取一致 —— 先均匀抽一部作品，再在该作品主角里均匀抽一位，
   * 所以每部作品的主角数为 n、参与作品数为 S 时每位加 `1/(S×n)`；同一角色
   * 出现在多部作品里时权重累加（他在每次抽取里都有更多机会被抽到）。
   */
  async listRankedCandidates(settings: CEESettings): Promise<CEERankedCandidate[]> {
    if (
      settings.useIndex ||
      settings.useSubjectPerYear ||
      settings.addedSubjects.length > 0 ||
      !settings.mainCharacterOnly
    )
      throw new AppError("CEE_RANKED_SETTINGS_INVALID", "排位题库只支持固定参数档");
    const currentYear = new Date(this.now()).getUTCFullYear();
    const endYear = Math.min(currentYear, settings.endYear);
    const ids = this.heatPoolSubjectIds(settings, settings.startYear, endYear);
    const leadsBySubject = this.availableSubjects(ids, settings, {});
    if (!leadsBySubject.length)
      throw new AppError("CEE_NO_SUBJECT", "选不到符合条件的作品，请调整范围");
    const weights = new Map<number, number>();
    for (const leads of leadsBySubject) {
      const share = 1 / (leadsBySubject.length * leads.length);
      for (const id of leads) weights.set(id, (weights.get(id) ?? 0) + share);
    }
    const candidates: CEERankedCandidate[] = [];
    for (const [id, weight] of [...weights].sort(([a], [b]) => a - b)) {
      candidates.push({ weight, character: await this.reader.getCharacter(id, settings) });
      // getCharacter 内部只有微任务级等待，整个循环不会让出线程：数据线程在这期间对其他请求
      // （猜歌查询、搜索、头像）完全失声。周期性让出一个宏任务，让它们能插队被处理。
      if (candidates.length % RANKED_YIELD_EVERY === 0) await Bun.sleep(0);
    }
    return candidates;
  }
}
