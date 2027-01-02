// ==================== 赛事：运行 ====================
// 内存里的赛事从哪来、改了之后推给谁、到点由谁叫醒，都只在这里；谁能做什么由赛事服务判断。
import type { CEETournamentRatingWindow } from "../../config/env/Tournament";
import { resolveCEETournamentPlans } from "../../domain/tournament/CEETournamentArrangement";
import {
  advanceCEETournamentDraws,
  nextCEETournamentDrawAt,
  type CEETournamentRandom,
} from "../../domain/tournament/CEETournamentDraws";
import {
  cleanCEETournamentRules,
  createCEETournamentRecord,
} from "../../domain/tournament/CEETournamentDirectory";
import type { CEETournamentFranchise } from "../../domain/tournament/CEETournamentEvents";
import { syncCEETournamentPredictions } from "../../domain/tournament/CEETournamentPredictions";
import { checkCEETournamentSubstitutions } from "../../domain/tournament/CEETournamentSubstitutions";
import {
  ceeTournamentPhaseOf,
  ceeTournamentScheduleOf,
  type CEETournamentMatchRecord,
  type CEETournamentRecord,
} from "../../domain/tournament/CEETournamentRecord";
import {
  isCEETournamentPredictionJoined,
  reconcileCEETournamentBets,
  type CEETournamentWallet,
} from "../../domain/tournament/CEETournamentWallets";
import { AppError } from "../../domain/Errors";
import {
  CEE_TOURNAMENT_LIMITS as LIMITS,
  type CEETournamentPayload,
} from "../../shared/CEETournament";
import type { CEEDataProvider } from "../../infrastructure/CEEData";
import { describeError, type EventLogger } from "../../infrastructure/EventLogger";
import { ceeTournamentGamblerOf } from "./CEETournamentAccess";
import { createId } from "./CEETournamentIds";
import { CEETournamentJournal, type CEETournamentTimer } from "./CEETournamentJournal";
import { ceeTournamentRowOf } from "./CEETournamentListing";
import { CEETournamentMatches, replayCEETournamentPlay } from "./CEETournamentMatches";
import { CEETournamentMotions } from "./CEETournamentMotions";
import { CEETournamentPresence } from "./CEETournamentPresence";
import { CEETournamentPracticeRoom } from "./CEETournamentPracticeRoom";
import { CEETournamentPublisher } from "./CEETournamentPublisher";
import {
  ceeTournamentWindowOf,
  requireCEETournamentAlive,
  requireCEETournamentRunning,
  type CEETournamentContext,
  type CEETournamentMatchRuntime,
  type CEETournamentRuntime,
} from "./CEETournamentRuntime";
import {
  CEETournamentUnreadable,
  type CEETournamentSaved,
  type CEETournamentStore,
} from "./CEETournamentStore";
import {
  predictionStatsOf,
  withCEETournamentRating11,
  type CEETournamentRatings,
} from "./CEETournamentRatings";
import { CEETournamentTimeline } from "./CEETournamentTimeline";
import { ceeTournamentLiveScore } from "./CEETournamentViews";

/** 推进时出了意外，隔这么久再试，不贴着同一个时刻空转。 */
const RETRY_MS = 5_000;
/** 单次定时的上限：更远的时刻由巡检重排，也避开 setTimeout 的取值上限。 */
const MAX_WAIT_MS = 60_000;
/** 启动时赛事还没读完，命令最多等这么久。 */
const LOAD_WAIT_MS = 5_000;
/** 大厅与「立刻捡钱」把这段时间里的变化并成一次推送。 */
const MERGE_MS = 1_000;
/** 已经结束的赛事没人看之后，再留这么久才移出内存。 */
const IDLE_MS = 5 * 60_000;
/** 停机时最多等这么久把改动写完。 */
const DRAIN_MS = 3_000;

export interface CEETournamentEngineOptions {
  readonly rating11?: CEETournamentRatingWindow;
  readonly store: CEETournamentStore;
  readonly data: CEEDataProvider;
  readonly franchiseOf: (characterId: number) => Promise<CEETournamentFranchise | null>;
  readonly logger?: Pick<EventLogger, "warn" | "error"> | undefined;
  readonly now: () => number;
  readonly random: () => number;
  readonly draw: CEETournamentRandom;
  readonly setTimer: CEETournamentTimer;
}

export class CEETournamentEngine {
  readonly ctx: CEETournamentContext;
  readonly publisher: CEETournamentPublisher;
  readonly matches: CEETournamentMatches;
  readonly motions: CEETournamentMotions;
  /** 按练习房编号单独索引。正式赛事的检索、恢复、排名和写入都只遍历 ctx.runtimes。 */
  private readonly practices = new Map<string, CEETournamentPracticeRoom>();
  private readonly timeline: CEETournamentTimeline;
  private readonly setTimer: CEETournamentTimer;
  private readonly rating11?: CEETournamentRatingWindow;
  private loaded = false;
  private loading: Promise<void> | null = null;
  /** 正在从库里读回来的赛事：几个人同时打开只读一次。 */
  private readonly fetching = new Map<string, Promise<CEETournamentRuntime | null>>();
  /** 正在删除的赛事：库里还在，但不能再读回来。 */
  private readonly removing = new Set<string>();
  /** 启动时接着上个进程清一次；之后只在有新删除或上次没清完时重试。 */
  private purgeNeeded = true;
  private purging = false;
  private cancelWake: (() => void) | null = null;
  /** 等着合并推送的几处，值是取消函数。 */
  private readonly merging = new Map<string, () => void>();

  constructor({ setTimer, rating11, ...options }: CEETournamentEngineOptions) {
    this.setTimer = setTimer;
    this.rating11 = rating11;
    const { store, now, logger } = options;
    this.ctx = {
      ...options,
      logger,
      journal: new CEETournamentJournal({
        store,
        now,
        setTimer,
        logger,
        onHealth: (tournamentId) => {
          const runtime = this.ctx.runtimes.get(tournamentId);
          if (runtime) this.publisher.tournament(runtime);
        },
      }),
      presence: new CEETournamentPresence(),
      runtimes: new Map(),
      stopping: false,
      replace: (runtime, record) => this.replace(runtime, record),
      changed: (runtime, matchId) => this.changed(runtime, matchId),
      advance: (runtime, matchId) => this.timeline.advance(runtime, matchId),
    };
    this.publisher = new CEETournamentPublisher(this.ctx, (parent) =>
      this.roomsOf(parent).map((room) => room.entry())
    );
    this.matches = new CEETournamentMatches(this.ctx);
    this.motions = new CEETournamentMotions(this.ctx, this.matches);
    this.timeline = new CEETournamentTimeline(this.ctx, this.matches, this.motions);
  }

  // ==================== 从库里读 ====================

  /** 读回没结束的赛事。读不到不影响别的玩法，由巡检与后来的命令再试。 */
  load(): Promise<void> {
    this.loading ??= this.loadActive()
      .catch((error: unknown) => {
        this.ctx.logger?.error("赛事读取失败，稍后重试", describeError(error));
      })
      .finally(() => {
        this.loading = null;
      });
    return this.loading;
  }
  private async loadActive(): Promise<void> {
    const { saved, broken } = await this.ctx.store.loadActive();
    const unreadable = [...broken];
    for (const entry of saved) {
      try {
        await this.restore(entry, false);
      } catch (error) {
        unreadable.push({ id: entry.record.id, reason: String(error) });
      }
    }
    if (unreadable.length > 0)
      this.ctx.logger?.error("有赛事读不出来，已跳过，原数据没有改动", { tournaments: unreadable });
    this.loaded = true;
    this.purgeRemoved();
    this.wake();
  }
  /** 启动后先等赛事读完；等太久就请对方稍后再试，不让命令一直挂着。 */
  async ready(): Promise<void> {
    if (this.loaded) return;
    let cancel = () => {};
    const timeout = new Promise<void>((resolve) => {
      cancel = this.setTimer(resolve, LOAD_WAIT_MS);
    });
    await Promise.race([this.load(), timeout]);
    cancel();
    if (!this.loaded) throw new AppError("TOURNAMENT_UNAVAILABLE", "赛事数据还在读取，请稍后再试");
  }

  /** 先把原始日志逐场读完、逐人核对，再一次性发布整届结果。重算失败时不改库、不混发两套评分。 */
  private async restore(saved: CEETournamentSaved, archived: boolean) {
    const window = this.rating11;
    if (!window || window.tournamentId !== saved.record.id) return this.adopt(saved, archived);
    const rating11: CEETournamentRatings = { window, matches: new Map() };
    for (const stats of saved.stats) {
      const match = saved.record.matches.find(({ id }) => id === stats.matchId);
      // 被管理员移除的场次只从赛程摘下，历史存盘仍在，不能据此复活该场。
      if (!match) continue;
      if (!match.frozen || !match.result)
        throw new CEETournamentUnreadable("评分重放缺少已结束的冻结对局");
      const events = await this.ctx.store.events(match.id);
      const play = replayCEETournamentPlay(match, events, true);
      rating11.matches.set(match.id, withCEETournamentRating11(stats, play));
    }
    return this.adopt(saved, archived, rating11);
  }

  /** `archived` 是库里此刻记的状态。赛程推不出来的在这里抛错，不进内存。 */
  private adopt(
    { record, stats, wallets }: CEETournamentSaved,
    archived: boolean,
    rating11?: CEETournamentRatings
  ): CEETournamentRuntime {
    // 存量赛事的可编辑规则同样服从新开局限制，已开打的对局只读自己的冻结规则。
    record = {
      ...record,
      rules: cleanCEETournamentRules(record.rules),
      stages: record.stages.map((stage) => ({
        ...stage,
        rules: cleanCEETournamentRules(stage.rules),
      })),
      ...(record.plans && {
        plans: record.plans.map((plan) => ({
          ...plan,
          draft: { ...plan.draft, rules: cleanCEETournamentRules(plan.draft.rules) },
        })),
      }),
      matches: record.matches.map((match) =>
        match.frozen
          ? match
          : {
              ...match,
              draft: { ...match.draft, rules: cleanCEETournamentRules(match.draft.rules) },
            }
      ),
    };
    ceeTournamentScheduleOf(record);
    const runtime: CEETournamentRuntime = {
      record,
      matches: new Map(),
      stats: new Map(stats.map((entry) => [entry.matchId, entry])),
      rating11,
      wallets: new Map(wallets),
      stale: false,
      archived,
      drawAt: null,
      usedAt: this.ctx.now(),
    };
    this.ctx.runtimes.set(record.id, runtime);
    this.refreshAll(runtime);
    for (const match of record.matches)
      if (match.frozen && !match.result) this.revive(runtime, match);
    return runtime;
  }

  /**
   * 取一个赛事；早就结束、不在内存里的去库里读。读之前先调 `onRead`，由调用方按来源限次：
   * 随便编一个编号也会走到这里。
   */
  async acquire(tournamentId: string, onRead: () => void): Promise<CEETournamentRuntime> {
    await this.ready();
    let runtime = this.ctx.runtimes.get(tournamentId) ?? null;
    if (!runtime && !this.removing.has(tournamentId)) {
      onRead();
      runtime = await this.fetch(tournamentId);
    }
    if (!runtime) throw new AppError("TOURNAMENT_NOT_FOUND", "赛事不存在，可能已经删除");
    runtime.usedAt = this.ctx.now();
    return runtime;
  }
  private async fetch(tournamentId: string): Promise<CEETournamentRuntime | null> {
    let reading = this.fetching.get(tournamentId);
    if (!reading) {
      reading = this.ctx.store
        .load(tournamentId)
        .then((saved) => saved && this.restore(saved, true))
        .finally(() => this.fetching.delete(tournamentId));
      this.fetching.set(tournamentId, reading);
    }
    try {
      return await reading;
    } catch (error) {
      this.ctx.logger?.error("赛事读取失败", { tournamentId, ...describeError(error) });
      const message =
        error instanceof CEETournamentUnreadable
          ? "这个赛事的数据读不出来，请联系 BakaGame 管理员"
          : "赛事暂时读不出来，请稍后再试";
      throw new AppError("TOURNAMENT_UNAVAILABLE", message);
    }
  }

  /** 把一场打过的对局读回内存；已经在内存里、或没开打的什么都不做。 */
  async loadMatch(runtime: CEETournamentRuntime, match: CEETournamentMatchRecord): Promise<void> {
    if (!this.matches.isStored(runtime, match)) return;
    try {
      await this.matches.load(runtime, match);
    } catch (error) {
      this.ctx.logger?.error("赛事对局读取失败", {
        tournamentId: runtime.record.id,
        matchId: match.id,
        ...describeError(error),
      });
      throw new AppError("TOURNAMENT_UNAVAILABLE", "对局记录暂时读不出来，请稍后再试");
    }
    const state = runtime.matches.get(match.id);
    if (!state || this.ctx.runtimes.get(runtime.record.id) !== runtime) return;
    // 没答完的题当场停住，不等下一次唤醒：不然先看到的是一个早就过期的倒计时。
    this.advanceMatch(runtime, match.id, state);
    this.attempt(runtime, match.id, () => this.changed(runtime, match.id));
  }
  /** 没打完的对局不等人来就读回来：到点的事要有人做。读不到的已经记过日志，由巡检再试。 */
  private revive(runtime: CEETournamentRuntime, match: CEETournamentMatchRecord): void {
    this.loadMatch(runtime, match).catch(() => {});
  }

  // ==================== 新建、改动与删除 ====================

  /** 存进库里才算建成。 */
  async create(
    draft: Omit<Parameters<typeof createCEETournamentRecord>[0], "now" | "createId">
  ): Promise<CEETournamentRecord> {
    requireCEETournamentRunning(this.ctx);
    const record = createCEETournamentRecord({ ...draft, now: this.ctx.now(), createId });
    try {
      await this.ctx.store.insert(ceeTournamentRowOf(record, this.ctx.now()));
    } catch (error) {
      this.ctx.logger?.error("赛事没有建好", { tournamentId: record.id, ...describeError(error) });
      throw new AppError("TOURNAMENT_UNAVAILABLE", "赛事没有建好，请稍后再试");
    }
    this.adopt({ record, stats: [], wallets: new Map() }, false);
    this.lobbyChanged();
    this.arm();
    return record;
  }

  /**
   * 先移出内存，之后的命令都当它不存在；库里没删掉就放回来。
   * 不在内存里的也能删：早就结束的，以及内容坏了、再也读不出来的。
   */
  async remove(id: string): Promise<void> {
    requireCEETournamentRunning(this.ctx);
    const { runtimes, journal, store, presence, logger } = this.ctx;
    if (this.removing.has(id)) throw new AppError("ACTION_PENDING", "正在删除这场赛事");
    this.removing.add(id);
    // 正好有人在打开它的话，等读完再一起移出去，不然读完又会放回内存。
    await this.fetching.get(id)?.catch(() => null);
    const runtime = runtimes.get(id);
    runtimes.delete(id);
    let uncertain = false;
    try {
      // 还排着队的改动先写完，免得删掉之后又被写回来。
      await journal.settled(id);
      requireCEETournamentRunning(this.ctx);
      try {
        await store.remove(id);
      } catch (error) {
        // 响应丢失不等于没有提交。确实还在才放回内存，连复核都失败就让下一次打开重新读。
        const current = await store.find(id).catch(() => undefined);
        if (current) throw error;
        if (current === undefined) {
          uncertain = true;
          logger?.error("赛事删除结果暂时无法核实", { tournamentId: id, ...describeError(error) });
        }
      }
    } catch (error) {
      if (runtime) runtimes.set(id, runtime);
      this.arm();
      if (error instanceof AppError) throw error;
      logger?.error("赛事没有删掉", { tournamentId: id, ...describeError(error) });
      throw new AppError("TOURNAMENT_UNAVAILABLE", "赛事没有删掉，请稍后再试");
    } finally {
      this.removing.delete(id);
    }
    if (runtime) for (const room of this.roomsOf(runtime)) this.closePractice(room, false);
    for (const watch of presence.ofTournament(id)) this.publisher.dropTournament(watch);
    for (const watch of presence.inMatchesOf(id)) this.publisher.dropMatch(watch);
    this.lobbyChanged();
    this.arm();
    this.purgeNeeded = true;
    this.purgeRemoved();
    if (uncertain) throw new AppError("TOURNAMENT_UNAVAILABLE", "删赛结果暂时无法核实，请稍后重查");
  }

  private purgeRemoved(): void {
    if (this.ctx.stopping || !this.purgeNeeded || this.purging) return;
    this.purging = true;
    this.purgeNeeded = false;
    void this.ctx.store
      .purgeRemoved(() => this.ctx.stopping)
      .catch((error: unknown) => {
        this.purgeNeeded = true;
        this.ctx.logger?.error("已删除赛事的附属数据清理失败，稍后重试", describeError(error));
      })
      .finally(() => {
        this.purging = false;
      });
  }

  /** 改记录：算出新的一份、换上、推送；没有变化就什么都不做。 */
  commit(
    runtime: CEETournamentRuntime,
    change: (record: CEETournamentRecord) => CEETournamentRecord
  ): void {
    const record = change(runtime.record);
    if (record === runtime.record) return;
    this.replace(runtime, record);
    this.publish(runtime);
  }
  private replace(runtime: CEETournamentRuntime, next: CEETournamentRecord): void {
    requireCEETournamentAlive(this.ctx, runtime);
    const now = this.ctx.now();
    // 先推导赛程、核对存盘格式：对不上时在这里抛错，什么都不换。
    const checked = checkCEETournamentSubstitutions(resolveCEETournamentPlans(next, createId));
    ceeTournamentScheduleOf(checked);
    const record = syncCEETournamentPredictions(runtime.record, checked, now, (id) =>
      isCEETournamentPredictionJoined(runtime.wallets, id)
    );
    const wallets = reconcileCEETournamentBets(
      runtime.record,
      record,
      predictionStatsOf(runtime),
      runtime.wallets,
      (accountId) => ceeTournamentGamblerOf(record, { accountId, admin: false }),
      now
    );
    this.ctx.store.check(record);
    runtime.record = record;
    runtime.stale = true;
    runtime.archived = ceeTournamentPhaseOf(record, now) === "finished";
    this.ctx.journal.save(record);
    for (const [accountId, wallet] of wallets) this.setWallet(runtime, accountId, wallet);
    const kept = new Set(record.matches.map(({ id }) => id));
    for (const matches of [runtime.matches, runtime.stats, runtime.rating11?.matches]) {
      if (!matches) continue;
      for (const matchId of matches.keys()) if (!kept.has(matchId)) matches.delete(matchId);
    }
  }

  /** 换上一个人改过的钱包。 */
  saveWallet(runtime: CEETournamentRuntime, accountId: string, wallet: CEETournamentWallet): void {
    requireCEETournamentAlive(this.ctx, runtime);
    this.setWallet(runtime, accountId, wallet);
    this.predictionsChanged(runtime);
  }
  private setWallet(
    { record, wallets }: CEETournamentRuntime,
    accountId: string,
    wallet: CEETournamentWallet
  ): void {
    wallets.set(accountId, wallet);
    this.ctx.journal.saveWallet(record.id, accountId, wallet);
  }

  // ==================== 练习房 ====================

  private roomsOf(parent: CEETournamentRuntime): CEETournamentPracticeRoom[] {
    return [...this.practices.values()].filter((room) => room.parent === parent);
  }
  practice(tournamentId: string, matchId: string): CEETournamentPracticeRoom | undefined {
    const room = this.practices.get(matchId);
    if (!room || room.parent !== this.ctx.runtimes.get(tournamentId)) return;
    if (room.closesAt > this.ctx.now()) return room;
    this.closePractice(room);
  }
  createPractice(
    parent: CEETournamentRuntime,
    accountId: string,
    label: string,
    source: CEETournamentPayload<"cee.tournament.practiceCreate">["source"]
  ): string {
    requireCEETournamentAlive(this.ctx, parent);
    const { now, random, data, franchiseOf, presence, logger } = this.ctx;
    // 清掉到期的再数；从核对名额到登记没有异步间隙。
    for (const room of this.practices.values())
      if (room.closesAt <= now()) this.closePractice(room);
    if (this.roomsOf(parent).length >= LIMITS.practicesPerTournament)
      throw new AppError("PRACTICE_LIMIT", "这个赛事的训练房已经开满了");
    if (
      [...this.practices.values()].filter((room) => room.creatorId === accountId).length >=
      LIMITS.practicesPerAccount
    )
      throw new AppError("PRACTICE_LIMIT", "你开的训练房已经到上限，请先关掉用不上的");
    const options = {
      now,
      random,
      data,
      franchiseOf,
      presence,
      logger,
      publisher: this.publisher,
      arm: () => this.arm(),
    };
    const room = new CEETournamentPracticeRoom(options, parent, accountId, label, source);
    this.practices.set(room.id, room);
    try {
      room.sync();
    } catch (error) {
      this.closePractice(room, false);
      throw error;
    }
    return room.id;
  }
  closePractice(room: CEETournamentPracticeRoom, publish = true): void {
    this.practices.delete(room.id);
    room.stop();
    for (const watch of this.ctx.presence.ofMatch(room.id)) this.publisher.dropMatch(watch);
    if (publish) this.publisher.practiceList(room.parent);
    this.arm();
  }

  // ==================== 推送 ====================

  /** 一场对局变了。赛事页只在它显示的比分与状态有变化时才跟着推。 */
  private changed(runtime: CEETournamentRuntime, matchId: string): void {
    if (runtime.stale) return this.publish(runtime);
    const moved = this.refresh(runtime, matchId);
    this.publisher.match(runtime, matchId);
    if (moved) {
      this.publisher.tournament(runtime);
      this.lobbyChanged();
    }
    this.arm();
  }
  /** 记录变了：名单、规则与赛果会影响别的对局，全部重算、全部推一遍。 */
  private publish(runtime: CEETournamentRuntime): void {
    runtime.stale = false;
    this.refreshAll(runtime);
    for (const room of this.roomsOf(runtime))
      this.attempt(room.runtime, room.id, () => room.sync());
    this.publisher.all(runtime);
    this.predictionsChanged(runtime);
    this.lobbyChanged();
    this.arm();
  }
  private refreshAll(runtime: CEETournamentRuntime): void {
    for (const { id, result } of runtime.record.matches)
      if (!result || runtime.matches.has(id)) this.refresh(runtime, id);
    runtime.drawAt = nextCEETournamentDrawAt(runtime.record, this.ctx.now());
  }
  /** 重算一场对局的倒数、合议与唤醒时刻；返回赛事页上显示的内容有没有变。 */
  private refresh(runtime: CEETournamentRuntime, matchId: string): boolean {
    const { match, state, now } = this.timeline.refresh(runtime, matchId);
    state.window = ceeTournamentWindowOf(match, state.play, now);
    state.wakeAt = this.timeline.nextWakeAt(runtime, matchId);
    const summary = JSON.stringify([
      state.window,
      state.play && ceeTournamentLiveScore(state.play),
    ]);
    const moved = summary !== state.summary;
    state.summary = summary;
    return moved;
  }
  private lobbyChanged(): void {
    if (this.ctx.presence.inLobby().length > 0) this.merge("lobby", () => this.publisher.lobby());
  }
  private predictionsChanged(runtime: CEETournamentRuntime): void {
    const { id } = runtime.record;
    if (this.ctx.presence.onPanel(id, "predictions").length > 0)
      this.merge(id, () => this.publisher.predictions(runtime));
  }
  private merge(key: string, push: () => void): void {
    if (this.ctx.stopping || this.merging.has(key)) return;
    const run = () => {
      this.merging.delete(key);
      // 定时器里抛出去就是未捕获异常，会让整个服务停机，别的玩法跟着断。
      this.attempt(this.ctx.runtimes.get(key) ?? null, null, push);
    };
    this.merging.set(key, this.setTimer(run, MERGE_MS));
  }

  // ==================== 唤醒 ====================

  /** 只留一个定时器，对准全部赛事里最近要动的时刻。 */
  private arm(): void {
    this.cancelWake?.();
    this.cancelWake = null;
    if (this.ctx.stopping) return;
    let next = Infinity;
    for (const room of this.practices.values())
      next = Math.min(next, room.closesAt, room.state.wakeAt ?? Infinity);
    for (const { drawAt, matches } of this.ctx.runtimes.values()) {
      next = Math.min(next, drawAt ?? Infinity);
      for (const { wakeAt } of matches.values()) next = Math.min(next, wakeAt ?? Infinity);
    }
    if (next === Infinity) return;
    const wait = Math.min(Math.max(next - this.ctx.now(), 1), MAX_WAIT_MS);
    this.cancelWake = this.setTimer(() => this.wake(), wait);
  }
  private wake(): void {
    if (this.ctx.stopping) return;
    for (const room of this.practices.values()) {
      if (room.closesAt <= this.ctx.now()) this.closePractice(room);
      else if ((room.state.wakeAt ?? Infinity) <= this.ctx.now()) {
        const done = this.attempt(room.runtime, room.id, () => room.advance());
        if (!done) room.state.wakeAt = room.state.retryAt = this.ctx.now() + RETRY_MS;
      }
    }
    for (const runtime of [...this.ctx.runtimes.values()]) {
      this.advanceDraws(runtime);
      for (const [matchId, state] of [...runtime.matches])
        if (state.wakeAt !== null && state.wakeAt <= this.ctx.now())
          this.advanceMatch(runtime, matchId, state);
    }
    this.arm();
  }
  private advanceMatch(
    runtime: CEETournamentRuntime,
    matchId: string,
    state: CEETournamentMatchRuntime
  ): void {
    const done = this.attempt(runtime, matchId, () => {
      this.timeline.advance(runtime, matchId);
      state.wakeAt = this.timeline.nextWakeAt(runtime, matchId);
    });
    if (!done) state.wakeAt = state.retryAt = this.ctx.now() + RETRY_MS;
  }
  /** 自动抽签：到点开始，之后每隔一阵多揭一签；揭晓的时刻由开始的时刻推出，不必每次都落库。 */
  private advanceDraws(runtime: CEETournamentRuntime): void {
    const now = this.ctx.now();
    if (runtime.drawAt === null || runtime.drawAt > now) return;
    const done = this.attempt(runtime, null, () => {
      const record = advanceCEETournamentDraws(runtime.record, now, this.ctx.draw);
      if (record !== runtime.record) return this.commit(runtime, () => record);
      runtime.drawAt = nextCEETournamentDrawAt(record, now);
      this.publisher.tournament(runtime);
    });
    if (!done) runtime.drawAt = now + RETRY_MS;
  }
  /** 一处失败不影响别的赛事与对局：记下来，过一会儿再试。返回这次成没成。 */
  private attempt(
    runtime: CEETournamentRuntime | null,
    matchId: string | null,
    run: () => void
  ): boolean {
    try {
      run();
      return true;
    } catch (error) {
      const tournamentId = runtime?.record.id ?? null;
      const context = { tournamentId, matchId, ...describeError(error) };
      this.ctx.logger?.error("赛事推进失败，稍后重试", context);
      return false;
    }
  }

  // ==================== 巡检与停机 ====================

  /** 补上没读到的与错过的，收走没人看的，并让阶段与在线人数跟上时间。 */
  runHousekeeping(): void {
    if (this.ctx.stopping) return;
    if (!this.loaded) {
      void this.load();
      return;
    }
    this.purgeRemoved();
    for (const runtime of [...this.ctx.runtimes.values()])
      this.attempt(runtime, null, () => this.tidy(runtime));
    this.attempt(null, null, () => this.publisher.lobby());
    this.wake();
  }
  private tidy(runtime: CEETournamentRuntime): void {
    const { presence, journal, runtimes, now } = this.ctx;
    const { record } = runtime;
    for (const match of record.matches) {
      if (!match.result) {
        this.revive(runtime, match);
        continue;
      }
      // 正在读的、还有事件没写进库的先留着：这时收起来，再读回来会缺掉最后几步。
      const busy = journal.isPending(record.id) || !!runtime.matches.get(match.id)?.loading;
      if (!busy && presence.ofMatch(match.id).length === 0) runtime.matches.delete(match.id);
    }
    const finished = ceeTournamentPhaseOf(record, now()) === "finished";
    if (finished !== runtime.archived) {
      runtime.archived = finished;
      journal.save(record);
    }
    const watched =
      presence.ofTournament(record.id).length > 0 || presence.inMatchesOf(record.id).length > 0;
    if (watched) {
      runtime.usedAt = now();
      // 连接积压时丢掉的推送在这里补上；内容没变的，差量那一层不会再发。
      this.publisher.all(runtime);
      // 自定义预测到点就截止，没有别的事会引出推送。
      this.publisher.predictions(runtime);
      for (const room of this.roomsOf(runtime)) this.publisher.match(room.runtime, room.id);
    } else if (
      finished &&
      !this.roomsOf(runtime).length &&
      !journal.isPending(record.id) &&
      now() - runtime.usedAt > IDLE_MS
    )
      runtimes.delete(record.id);
  }

  /** 停机开始：把正在答的题停住，之后不再推进，断开也不算掉线。 */
  shutdown(): void {
    if (this.ctx.stopping) return;
    for (const runtime of this.ctx.runtimes.values())
      this.attempt(runtime, null, () => this.matches.suspend(runtime));
    this.ctx.stopping = true;
    for (const room of this.practices.values()) room.stop();
    this.practices.clear();
    this.arm();
    for (const cancel of this.merging.values()) cancel();
    this.merging.clear();
  }
  /** 停机前把排着队的改动写完。 */
  drain(): Promise<void> {
    return this.ctx.journal.drain(DRAIN_MS);
  }
}
