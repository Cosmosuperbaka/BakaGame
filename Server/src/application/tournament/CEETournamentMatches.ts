// ==================== 赛事：对局推进 ====================
// 选手的作答、裁判的裁决、计时与掉线都写成事件，由领域层应用；这里只管此刻能不能做、谁来触发。
import type { CEECharacterSummary, CEECharacterView, CEESettings } from "../../shared/CEE";
import type {
  CEETournamentAnswerPopularity,
  CEETournamentPayload,
  CEETournamentRuling,
} from "../../shared/CEETournament";
import { fitsCEETournamentAnswerPopularity } from "../../domain/tournament/CEETournamentAnswerPopularity";
import {
  awardCEETournamentMatch,
  countCompletedCEETournamentGames,
  finishCEETournamentMatch,
  freezeCEETournamentMatch,
  requireCEETournamentMatch,
} from "../../domain/tournament/CEETournamentArrangement";
import type { CEETournamentEvent } from "../../domain/tournament/CEETournamentEvents";
import {
  ceeTournamentActiveSeats,
  ceeTournamentPlayDeadline,
  copyCEETournamentPlay,
  createCEETournamentPlay,
  type CEETournamentPlay,
} from "../../domain/tournament/CEETournamentPlay";
import {
  applyCEETournamentEvent,
  ceeTournamentPlayProblem,
  requireCEETournamentAction,
  requireCEETournamentGuess,
} from "../../domain/tournament/CEETournamentPlayFlow";
import {
  ceeTournamentDrainAt,
  ceeTournamentRulesOf,
  type CEETournamentMatchRecord,
  type CEETournamentRecord,
} from "../../domain/tournament/CEETournamentRecord";
import type { CEETournamentAuthority } from "../../domain/tournament/CEETournamentReschedule";
import { playedCEETournamentSeries } from "../../domain/tournament/CEETournamentScoring";
import { judgeCEEGuess } from "../../domain/CEERound";
import { AppError } from "../../domain/Errors";
import { ceeTournamentCrewOf } from "./CEETournamentAccess";
import {
  CEE_TOURNAMENT_GRACE_MS,
  ceeTournamentAbsentees,
  ceeTournamentEmptyEntrant,
  ceeTournamentHold,
  ceeTournamentMatchState,
  ceeTournamentSceneOf,
  ceeTournamentStartProblem,
  ceeTournamentOriginalStatsOf,
  ceeTournamentWindowOf,
  lacksCEETournamentDirector,
  requireCEETournamentAlive,
  requireCEETournamentCurrent,
  requireCEETournamentRunning,
  requireCEETournamentReferee,
  type CEETournamentMatchContext,
  type CEETournamentDue,
  type CEETournamentRuntime,
  type CEETournamentScene,
} from "./CEETournamentRuntime";
import { withCEETournamentRating11 } from "./CEETournamentRatings";
import { CEETournamentUnreadable } from "./CEETournamentStore";

/** 点了继续之后的倒数，让双方都准备好。 */
export const CEE_TOURNAMENT_RESUME_MS = 3_000;
/** 自动进行的比赛里，两题之间留给大家看结果的时间。 */
export const CEE_TOURNAMENT_AUTO_MS = 10_000;
/** 同一场尽量不重复出题；题目范围太小、抽了这么多次仍重复时就用它，不让比赛卡住。 */
const ANSWER_TRIES = 20;

type WithoutTime<T> = T extends unknown ? Omit<T, "at"> : never;
type EventDraft = WithoutTime<CEETournamentEvent>;
type RulingOf<K extends CEETournamentRuling["kind"]> = Extract<CEETournamentRuling, { kind: K }>;

export class CEETournamentMatches {
  /** 正在查角色资料的席位：同一个人一次只能提交一个。 */
  private readonly guessing = new Set<string | object>();

  constructor(private readonly ctx: CEETournamentMatchContext) {}

  private sceneOf(runtime: CEETournamentRuntime, matchId: string): CEETournamentScene {
    return ceeTournamentSceneOf(this.ctx, runtime, matchId);
  }

  /** 对局变化的唯一入口。`record` 是同时要换上的赛事记录（定名单、裁定赛果），两者一起落库。 */
  private emit(
    runtime: CEETournamentRuntime,
    matchId: string,
    draft: EventDraft,
    options: { record?: CEETournamentRecord; at?: number } = {}
  ): void {
    const { ctx } = this;
    const base = options.record ?? runtime.record;
    const match = requireCEETournamentMatch(base, matchId);
    const state = ceeTournamentMatchState(runtime, matchId);
    requireCEETournamentAlive(ctx, runtime);
    // 日志还没读回来就接着写，会把原来的事件盖掉。
    if (
      !runtime.practice &&
      !state.play &&
      requireCEETournamentMatch(runtime.record, matchId).frozen
    )
      throw new Error("对局日志还没有读回来");
    const now = options.at ?? ctx.now();
    // 在副本上应用，全部成功再换上：中途出错时这一场仍停在上一件事之后。
    const play = state.play
      ? copyCEETournamentPlay(state.play)
      : createCEETournamentPlay(matchId, match.frozen!, now, Boolean(runtime.rating11));
    // 时钟回拨时沿用上一件事的时刻：日志里的时间只能往前走。
    const event = { ...draft, at: Math.max(now, play.lastAt) } as CEETournamentEvent;
    applyCEETournamentEvent(play, event);
    const ranking = play.series.ranking?.map((batch) => [...batch]);
    const record =
      ranking && !match.result
        ? finishCEETournamentMatch(base, matchId, {
            ...playedCEETournamentSeries(play.series),
            ranking,
            endedAt: event.at,
          })
        : countCompletedCEETournamentGames(base, match, play.series.games.length);
    if (record !== runtime.record) this.replace(runtime, matchId, record, play);
    ctx.journal.append(record.id, { matchId, seq: state.seq, event });
    state.play = play;
    state.seq += 1;
    state.interrupted = false;
    ctx.changed(runtime, matchId);
  }

  /** 换上新记录。这一场刚有赛果时定下选手数据，与赛果一起落库；改判只改赛果。 */
  private replace(
    runtime: CEETournamentRuntime,
    matchId: string,
    record: CEETournamentRecord,
    play: CEETournamentPlay | null
  ): void {
    const { ctx } = this;
    const known = requireCEETournamentMatch(runtime.record, matchId).result;
    const match = requireCEETournamentMatch(record, matchId);
    const stats =
      match.result && !known ? ceeTournamentOriginalStatsOf(runtime, match, play) : null;
    // 两份都算完再提交赛果，不能留下只有赛果却没有最后一手的半份存档。
    const rated = stats && runtime.rating11 && play ? withCEETournamentRating11(stats, play) : null;
    ctx.replace(runtime, record);
    if (!stats) return;
    if (rated) runtime.rating11!.matches.set(matchId, rated);
    runtime.stats.set(matchId, stats);
    ctx.journal.saveStats(record.id, stats);
  }

  // ---------- 裁决 ----------

  /** 这项裁决此刻能不能做，不能就抛出原因；只核对，不改任何东西。 */
  requireRuling(scene: CEETournamentScene, ruling: CEETournamentRuling): void {
    const { record, match, state } = scene;
    if (match.result) throw new AppError("MATCH_FINISHED", "这场对局已经有了赛果");
    if (ruling.kind === "start") return this.requireStartable(scene, ruling);
    if (ruling.kind === "award") {
      if (ceeTournamentWindowOf(match, state.play, scene.now) === "before")
        throw new AppError("INVALID_PHASE", "还没到开赛时间");
      awardCEETournamentMatch(record, match.id, { ...ruling, by: [] }, null, scene.now);
      return;
    }
    const { play } = state;
    if (!play) throw new AppError("INVALID_PHASE", "比赛还没有开始");
    requireCEETournamentAction(play, ruling.kind);
    if (ruling.kind === "resume") {
      if (state.resume) throw new AppError("INVALID_PHASE", "正在倒数，马上继续");
      if (state.preparing)
        throw new AppError("INVALID_PHASE", "服务器刚重启，还在准备数据，过一会儿再继续");
      return requirePresent(scene, ruling.force);
    }
    const stale =
      ruling.kind === "nextGame"
        ? ruling.game !== play.series.number + 1
        : ruling.number !== play.question?.number;
    if (stale) throw new AppError("QUESTION_CHANGED", "比赛已经进到别的题了");
  }

  /** 核对过后执行一项裁决，`by` 是裁的人；开题要等题库，其余当场生效。 */
  async rule(
    runtime: CEETournamentRuntime,
    matchId: string,
    ruling: CEETournamentRuling,
    by: string[],
    authorId: string
  ): Promise<void> {
    if (ruling.kind === "start") return this.start(runtime, matchId, ruling, by, authorId);
    const scene = this.sceneOf(runtime, matchId);
    this.requireRuling(scene, ruling);
    if (ruling.kind === "award") return this.award(runtime, matchId, ruling, by);
    if (ruling.kind === "resume") {
      const { state, now } = scene;
      state.resume = {
        at: now + CEE_TOURNAMENT_RESUME_MS,
        by,
        waived: ceeTournamentHold(scene),
      };
      if (ruling.force) state.missing.clear();
      return this.ctx.changed(runtime, matchId);
    }
    this.emit(
      runtime,
      matchId,
      ruling.kind === "void"
        ? { type: "voided", note: ruling.note, by }
        : { type: ruling.kind === "nextGame" ? "gameStarted" : "bansReset", by }
    );
  }

  private requireStartable(
    scene: CEETournamentScene,
    { number, force, characterId }: Omit<RulingOf<"start">, "kind">
  ): void {
    requireCEETournamentRunning(this.ctx);
    const problem = ceeTournamentStartProblem(scene);
    if (problem) throw new AppError("INVALID_PHASE", problem);
    if (number !== (scene.state.play?.question?.number ?? 0) + 1)
      throw new AppError("QUESTION_CHANGED", "比赛已经进到别的题了");
    const byReferee = isCEETournamentRefereePicking(scene);
    if (byReferee && characterId === undefined)
      throw new AppError("ANSWER_REQUIRED", "这一场由裁判出题，请先选好角色");
    if (!byReferee && characterId !== undefined)
      throw new AppError("MATCH_CHANGED", "这一场改成系统抽题了，请重新开题");
    if (characterId !== undefined && scene.state.play?.usedAnswers.includes(characterId))
      throw new AppError("ANSWER_USED", "这个角色在这一场已经出过了，请换一个");
    requirePresent(scene, force);
  }
  /** 裁判出题时选的是谁，给其他裁判表态时看。 */
  async pickOf(
    { record, match }: CEETournamentScene,
    characterId: number
  ): Promise<CEECharacterSummary> {
    const { settings } = ceeTournamentRulesOf(record, match);
    const { id, name, nameCn, imageUrl } = await this.ctx.data.getCharacter(characterId, settings);
    return imageUrl === undefined ? { id, name, nameCn } : { id, name, nameCn, imageUrl };
  }

  /** 开下一题：抽题、查裁判选的角色都要等题库，先占住位置，拿到之后再核对一遍还能不能开。 */
  private async start(
    runtime: CEETournamentRuntime,
    matchId: string,
    ruling: Omit<RulingOf<"start">, "kind">,
    by: string[],
    authorId?: string
  ): Promise<void> {
    const { ctx } = this;
    const before = this.sceneOf(runtime, matchId);
    this.requireStartable(before, ruling);
    const { state } = before;
    const waived = ceeTournamentHold(before);
    if (ruling.force) state.missing.clear();
    const { settings, answerPopularity } = ceeTournamentRulesOf(before.record, before.match);
    state.picking = true;
    ctx.changed(runtime, matchId);
    try {
      const answer =
        ruling.characterId === undefined
          ? await this.pickAnswer(settings, state.play?.usedAnswers ?? [], answerPopularity)
          : await ctx.data.getCharacter(ruling.characterId, settings);
      const franchise = await ctx.franchiseOf(answer.id);
      state.picking = false;
      requireCEETournamentAlive(ctx, runtime);
      const scene = this.sceneOf(runtime, matchId);
      const current = ceeTournamentRulesOf(scene.record, scene.match);
      if (authorId !== undefined) requireCEETournamentReferee(scene, authorId);
      // 自动倒数结束后还要等题库。期间缺人就收回这次开题，到齐后再倒数。
      else if (
        !current.flow.autoStart ||
        ceeTournamentAbsentees(scene).length > 0 ||
        autoStepOf(scene) !== "start"
      )
        return ctx.changed(runtime, matchId);
      this.requireStartable(scene, ruling);
      if (
        current.settings !== settings ||
        (ruling.characterId === undefined && current.answerPopularity !== answerPopularity)
      )
        throw new AppError("MATCH_CHANGED", "规则刚刚改过，请重新开题");
      const change = scene.match.frozen
        ? {}
        : { record: freezeCEETournamentMatch(scene.record, matchId) };
      this.emit(
        runtime,
        matchId,
        {
          type: "started",
          answer,
          franchise,
          by,
          waived: waived ?? ceeTournamentHold(scene),
          ...(current.scoring.bans?.every === 1 && { independentBans: true as const }),
        },
        change
      );
    } catch (error) {
      state.picking = false;
      // 抽题期间这一场可能已经删了，那就没有页面要更新。
      if (
        !ctx.stopping &&
        ctx.runtimes.get(runtime.record.id) === runtime &&
        runtime.record.matches.some((entry) => entry.id === matchId)
      )
        ctx.changed(runtime, matchId);
      throw error;
    }
  }
  private async pickAnswer(
    settings: CEESettings,
    used: readonly number[],
    range?: CEETournamentAnswerPopularity
  ): Promise<CEECharacterView> {
    const { data, random } = this.ctx;
    let answer = await data.chooseRandomCharacter(settings, random, range);
    for (let tries = 1; used.includes(answer.id) && tries < ANSWER_TRIES; tries++)
      answer = await data.chooseRandomCharacter(settings, random, range);
    if (range && !fitsCEETournamentAnswerPopularity(answer.popularity, range))
      throw new AppError("CEE_NO_CHARACTER", "题目角色人气不在指定范围内，请重新抽题");
    return answer;
  }

  /** 裁定赛果，管理员也用它改判；还在答的题随之作废，比分照当时打到的记。 */
  award(
    runtime: CEETournamentRuntime,
    matchId: string,
    award: Pick<RulingOf<"award">, "ranking" | "note">,
    by: string[],
    authority: CEETournamentAuthority = "manager"
  ): void {
    const { result } = requireCEETournamentMatch(runtime.record, matchId);
    const { play } = ceeTournamentMatchState(runtime, matchId);
    const played = result ?? (play && playedCEETournamentSeries(play.series));
    const record = awardCEETournamentMatch(
      runtime.record,
      matchId,
      { ranking: award.ranking, note: award.note, by },
      played,
      this.ctx.now(),
      authority
    );
    if (play?.question?.phase === "guessing")
      return this.emit(runtime, matchId, { type: "voided", note: "已裁定赛果", by }, { record });
    this.replace(runtime, matchId, record, play);
    this.ctx.changed(runtime, matchId);
  }

  /** 导播开关 X 光，换题后沿用。 */
  xray(runtime: CEETournamentRuntime, matchId: string, on: boolean, by: string[]): void {
    const { play } = ceeTournamentMatchState(runtime, matchId);
    if (!play) throw new AppError("INVALID_PHASE", "比赛还没有开始");
    if (play.xray !== on) this.emit(runtime, matchId, { type: "xray", on, by });
  }

  // ---------- 选手 ----------

  async guess(
    runtime: CEETournamentRuntime,
    matchId: string,
    seatId: string,
    { number, characterId }: CEETournamentPayload<"cee.tournament.guess">,
    stillCurrent?: () => boolean
  ): Promise<void> {
    const { ctx } = this;
    const occupant = runtime.practice?.occupant(seatId);
    const check = (): CEETournamentPlay => {
      // 停机时已经暂停的题仍按原有作答契约返回 MATCH_PAUSED，写事件前再核对服务状态。
      requireCEETournamentCurrent(ctx, runtime);
      if (
        (runtime.practice && (!occupant || occupant !== runtime.practice.occupant(seatId))) ||
        (stillCurrent && !stillCurrent())
      )
        throw new AppError("SEAT_CHANGED", "这个席位已经换人了");
      // 唤醒可能晚于截止时刻：先把到点的事做完，超时之后才提交的不算数。
      ctx.advance(runtime, matchId);
      const { play } = ceeTournamentMatchState(runtime, matchId);
      if (!play) throw new AppError("INVALID_PHASE", "比赛还没有开始");
      if (play.question?.number !== number)
        throw new AppError("QUESTION_CHANGED", "比赛已经进到别的题了");
      requireCEETournamentGuess(play, seatId, characterId);
      requireCEETournamentRunning(ctx);
      return play;
    };
    const { room } = check();
    const key = occupant ?? `${matchId} ${seatId}`;
    if (this.guessing.has(key)) throw new AppError("ACTION_PENDING", "上一次猜测还在提交");
    this.guessing.add(key);
    try {
      const [character, franchise] = await Promise.all([
        ctx.data.getCharacter(characterId, room.settings),
        ctx.franchiseOf(characterId),
      ]);
      // 查资料的这段时间里可能到时、暂停，或者队友先猜中了。
      const { answer, settings } = check().room.round!;
      // 日志保留同名词的各类命中，投影时先裁掉禁用的类别，再合并剩余线索。
      const verdict = judgeCEEGuess(character, answer, settings, "byKind");
      this.emit(runtime, matchId, { type: "guessed", seatId, ...verdict, franchise });
    } finally {
      this.guessing.delete(key);
    }
  }

  // ---------- 在场 ----------

  /** 有人打开了这场对局。选手用网页打开自己这一场不算到场，比赛仍要等他换客户端回来。 */
  joined(runtime: CEETournamentRuntime, matchId: string, memberId: string): void {
    const { online, state } = this.sceneOf(runtime, matchId);
    if (online.has(memberId)) state.missing.delete(memberId);
    this.ctx.changed(runtime, matchId);
  }
  /** 本来在场的人关掉了这场对局；同一账号还有别的页面开着就不算离场。 */
  left(runtime: CEETournamentRuntime, matchId: string, memberId: string): void {
    const { online, state, now } = this.sceneOf(runtime, matchId);
    if (online.has(memberId)) return;
    state.missing.set(memberId, now);
    this.ctx.changed(runtime, matchId);
  }

  // ---------- 到点推进 ----------

  /** 两个倒数都跟着在场情况走：有人掉线就取消，人齐了再重新数。 */
  refresh(scene: CEETournamentScene): void {
    const { record, match, state, now } = scene;
    const auto = ceeTournamentRulesOf(record, match).flow.autoStart && !match.result;
    const complete = ceeTournamentAbsentees(scene).length === 0;
    if (!state.play?.pause || !complete || state.preparing) state.resume = null;
    else if (auto && !lacksCEETournamentDirector(scene))
      state.resume ??= { at: now + CEE_TOURNAMENT_RESUME_MS, by: [], waived: null };
    const ready = auto && complete && autoStepOf(scene) !== null;
    if (!ready) state.autoStartAt = null;
    // 数到头的已经用过了，下一步从头数。
    else if (state.autoStartAt === null || state.autoStartAt <= now)
      state.autoStartAt = now + CEE_TOURNAMENT_AUTO_MS;
  }
  private runAutoStep(runtime: CEETournamentRuntime, scene: CEETournamentScene): void {
    const { match, state } = scene;
    const step = autoStepOf(scene);
    state.autoStartAt = null;
    if (step === "nextGame") return this.emit(runtime, match.id, { type: "gameStarted", by: [] });
    if (step !== "start") return;
    const number = (state.play?.question?.number ?? 0) + 1;
    this.start(runtime, match.id, { number, force: false }, []).catch((error: unknown) => {
      if (this.ctx.stopping) return;
      // 抽题失败后会重新倒数再试，这里只留记录。
      this.ctx.logger?.warn("赛事自动开题失败", { matchId: match.id, error: String(error) });
    });
  }

  /** 这场对局接下来要发生的事。没有写成事件的只有开放与截止两个时刻，由时间线另外盯着。 */
  due(runtime: CEETournamentRuntime, scene: CEETournamentScene): CEETournamentDue[] {
    const { match, state } = scene;
    const { play } = state;
    if (play && state.interrupted) {
      const at = play.lastAt;
      return [{ at, run: () => this.emit(runtime, match.id, { type: "paused" }, { at }) }];
    }
    const due: CEETournamentDue[] = [];
    const emitAt = (at: number, event: EventDraft) =>
      due.push({ at, run: () => this.emit(runtime, match.id, event) });
    if (state.autoStartAt !== null)
      due.push({ at: state.autoStartAt, run: () => this.runAutoStep(runtime, scene) });
    if (play?.question?.phase !== "guessing" || match.result) return due;
    emitAt(ceeTournamentDrainAt(match), {
      type: "voided",
      note: "到结束时间仍没有答完",
      by: [],
    });
    if (play.pause) {
      if (state.resume) {
        const { at, by, waived } = state.resume;
        emitAt(at, { type: "resumed", by, waived });
      }
      return due;
    }
    const deadline = ceeTournamentPlayDeadline(play);
    if (deadline !== null) {
      const seats = play.frozen.seats.map((seat) => seat.memberId);
      emitAt(deadline, { type: "elapsed", offline: seats.filter((id) => !scene.online.has(id)) });
    }
    const leftAt = ceeTournamentAbsentees(scene).map((member) => state.missing.get(member.id)!);
    if (leftAt.length > 0)
      emitAt(Math.min(...leftAt) + CEE_TOURNAMENT_GRACE_MS, { type: "paused" });
    return due;
  }

  /** 停机前把正在答的题停住，剩余时间原样留到重启之后。 */
  suspend(runtime: CEETournamentRuntime): void {
    for (const [matchId, { play }] of runtime.matches)
      if (play?.question?.phase === "guessing" && !play.pause)
        this.emit(runtime, matchId, { type: "paused" });
  }

  // ---------- 读回 ----------

  /** 打过、但不在内存里的对局：要用得先把整场日志读回来重放。没开打的、读不懂的都不算。 */
  isStored(runtime: CEETournamentRuntime, match: CEETournamentMatchRecord): boolean {
    const state = ceeTournamentMatchState(runtime, match.id);
    return !runtime.practice && match.frozen !== null && !state.play && !state.broken;
  }
  /** 读回一场对局；几个人同时打开只读一次。库一时读不到就抛错，可以再试。 */
  async load(runtime: CEETournamentRuntime, match: CEETournamentMatchRecord): Promise<void> {
    if (!this.isStored(runtime, match)) return;
    const state = ceeTournamentMatchState(runtime, match.id);
    state.loading ??= this.replay(runtime, match.id).finally(() => {
      state.loading = null;
    });
    await state.loading;
  }
  /**
   * 重放日志，接着上次打。没答完的题停在最后一件事发生的时刻：停机多久都不算选手的时间，
   * 等原来的人回来、由裁判点继续。读不懂的对局只能裁定，不影响别的对局。
   */
  private async replay(runtime: CEETournamentRuntime, matchId: string): Promise<void> {
    const state = ceeTournamentMatchState(runtime, matchId);
    // 读库期间裁判名单等可能改过，一律用读完那一刻的安排。
    const current = () => requireCEETournamentMatch(runtime.record, matchId);
    let play: CEETournamentPlay;
    try {
      const events = await this.ctx.store.events(matchId);
      play = replayCEETournamentPlay(current(), events, Boolean(runtime.rating11));
      state.seq = events.length;
    } catch (error) {
      if (!(error instanceof CEETournamentUnreadable)) throw error;
      state.broken = true;
      const context = { tournamentId: runtime.record.id, matchId, error: error.message };
      this.ctx.logger?.error("赛事对局读取失败，只能裁定赛果", context);
      return;
    }
    state.play = play;
    const match = current();
    if (match.result) return;
    const waiting = ceeTournamentActiveSeats(play);
    state.interrupted = waiting.length > 0 && !play.pause;
    if (match.crew.pauseWithoutDirector)
      waiting.push(...ceeTournamentCrewOf(runtime.record, match, "director").map(({ id }) => id));
    for (const memberId of waiting) state.missing.set(memberId, play.lastAt);
    if (play.question?.phase === "guessing") this.prepare(runtime, matchId);
  }
  /** 等作品系列推算好，再放行没答完的那一题。 */
  private prepare(runtime: CEETournamentRuntime, matchId: string): void {
    const { ctx } = this;
    const state = ceeTournamentMatchState(runtime, matchId);
    const ready = () => {
      state.preparing = false;
      if (runtime.record.matches.some(({ id }) => id === matchId)) ctx.changed(runtime, matchId);
    };
    state.preparing = true;
    ctx.franchiseOf(state.play!.room.round!.answer.id).then(ready, ready);
  }
}

/** 这一场由裁判选角色出题，不由系统抽。 */
export const isCEETournamentRefereePicking = ({
  record,
  match,
}: Pick<CEETournamentScene, "record" | "match">): boolean =>
  ceeTournamentRulesOf(record, match).settings.answerMode === "manual";

/** 该在场的人不在时不往下走；`force` 表示决定不等了。 */
function requirePresent(scene: CEETournamentScene, force: boolean): void {
  const hold = force ? null : ceeTournamentHold(scene);
  if (hold !== null) throw new AppError("MATCH_WAITING", hold);
}

/** 自动进行时接下来该做什么；条件还不满足为 null。 */
function autoStepOf(scene: CEETournamentScene): "start" | "nextGame" | null {
  const { match, state, now } = scene;
  const { play } = state;
  if (ceeTournamentEmptyEntrant(scene) !== null || lacksCEETournamentDirector(scene)) return null;
  if (play && ceeTournamentPlayProblem(play, "nextGame") === null)
    return ceeTournamentWindowOf(match, play, now) === "open" ? "nextGame" : null;
  // 裁判出题的要等他选好角色，不能自己开。
  if (isCEETournamentRefereePicking(scene)) return null;
  return ceeTournamentStartProblem(scene) === null ? "start" : null;
}

/** 从日志重放出一场对局；内容对不上抛 `CEETournamentUnreadable`。 */
export function replayCEETournamentPlay(
  { id, frozen }: CEETournamentMatchRecord,
  events: readonly CEETournamentEvent[],
  collectRating11 = false
): CEETournamentPlay {
  const [first] = events;
  if (!first) throw new CEETournamentUnreadable("开打过的对局没有任何事件");
  try {
    const play = createCEETournamentPlay(id, frozen!, first.at, collectRating11);
    for (const event of events) applyCEETournamentEvent(play, event);
    return play;
  } catch (error) {
    throw new CEETournamentUnreadable(`日志重放不下去：${String(error)}`);
  }
}
