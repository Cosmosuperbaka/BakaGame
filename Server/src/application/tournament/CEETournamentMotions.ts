// ==================== 赛事：裁判合议 ====================
// 在场裁判只有一位时裁决立即生效；有几位时先成为合议，其余几位都同意才执行，一人反对即作废。
// 合议只在内存里，重启即清。
import {
  CEE_TOURNAMENT_LIMITS,
  type CEETournamentMotionEnd,
  type CEETournamentPayload,
  type CEETournamentRuling,
} from "../../shared/CEETournament";
import type { CEETournamentMemberRecord } from "../../domain/tournament/CEETournamentRecord";
import { AppError } from "../../domain/Errors";
import { ceeTournamentCrewOf } from "./CEETournamentAccess";
import type { CEETournamentMatches } from "./CEETournamentMatches";
import {
  CEE_TOURNAMENT_GRACE_MS,
  ceeTournamentMatchState,
  ceeTournamentPresentReferees,
  ceeTournamentSceneOf,
  requireCEETournamentAlive,
  requireCEETournamentReferee,
  type CEETournamentMatchContext,
  type CEETournamentDue,
  type CEETournamentMotion,
  type CEETournamentRuntime,
  type CEETournamentScene,
} from "./CEETournamentRuntime";

/** 作废的合议多留这么久，让大家看清是为什么。 */
const ENDED_MS = 5_000;

const isOpen = (motion: CEETournamentMotion | null): motion is CEETournamentMotion =>
  motion !== null && motion.ended === null;

/** 裁决由谁作出，写进记录：提出的人在前，其余是同意的。 */
const signersOf = (
  { roster }: CEETournamentScene,
  { authorId, approved }: Pick<CEETournamentMotion, "authorId" | "approved">
): string[] =>
  [authorId, ...approved].flatMap(
    (id) => roster.members.find((member) => member.id === id)?.label ?? []
  );

/** 还要等谁表态：在场裁判里除去发起人与已经同意的。后到场的也要问。 */
export const ceeTournamentMotionPending = (
  scene: CEETournamentScene,
  { authorId, approved }: CEETournamentMotion
): CEETournamentMemberRecord[] =>
  ceeTournamentPresentReferees(scene).filter(({ id }) => id !== authorId && !approved.has(id));

export class CEETournamentMotions {
  constructor(
    private readonly ctx: CEETournamentMatchContext,
    private readonly matches: CEETournamentMatches
  ) {}

  /** 提出一项裁决。返回要不要等其他裁判同意；不用等的已经执行完了。 */
  async propose(
    runtime: CEETournamentRuntime,
    matchId: string,
    authorId: string,
    ruling: CEETournamentRuling,
    officiate: () => boolean
  ): Promise<boolean> {
    let scene = ceeTournamentSceneOf(this.ctx, runtime, matchId);
    requireNoMotion(scene);
    this.matches.requireRuling(scene, ruling);
    // 通过裁决校验就已开始执裁。查题期间另一位裁判提出的裁决也要等他表态。
    if (!officiate()) throw new AppError("FORBIDDEN", "当前页面已不在本场执裁");
    if (ceeTournamentPresentReferees(scene).every(({ id }) => id === authorId)) {
      scene.state.motion = null;
      const by = signersOf(scene, { authorId, approved: new Set() });
      await this.matches.rule(runtime, matchId, ruling, by, authorId);
      return false;
    }
    // 不用查角色的当场登记，查过角色的按返回时的局面重新核对。
    let pick: CEETournamentMotion["pick"] = null;
    if (ruling.kind === "start" && ruling.characterId !== undefined) {
      pick = await this.matches.pickOf(scene, ruling.characterId);
      requireCEETournamentAlive(this.ctx, runtime);
      scene = ceeTournamentSceneOf(this.ctx, runtime, matchId);
      requireNoMotion(scene);
      requireCEETournamentReferee(scene, authorId);
      if (!officiate()) throw new AppError("FORBIDDEN", "当前页面已不在本场执裁");
      this.matches.requireRuling(scene, ruling);
    }
    scene.state.motion = {
      id: crypto.randomUUID(),
      ruling,
      pick,
      authorId,
      approved: new Set(),
      expiresAt: this.ctx.now() + CEE_TOURNAMENT_LIMITS.motionMs,
      ended: null,
    };
    this.ctx.changed(runtime, matchId);
    return true;
  }

  /** 最后一位同意的人等到执行完：没能执行的原因直接回给他。 */
  async vote(
    runtime: CEETournamentRuntime,
    matchId: string,
    refereeId: string,
    { motionId, approve }: CEETournamentPayload<"cee.tournament.motionVote">
  ): Promise<void> {
    const scene = ceeTournamentSceneOf(this.ctx, runtime, matchId);
    const motion = requireMotion(scene, motionId);
    if (motion.authorId === refereeId)
      throw new AppError("FORBIDDEN", "这是你自己提出的裁决，可以撤回");
    if (!approve) return this.end(runtime, matchId, motion, "rejected", refereeId);
    const agreed = { ...motion, approved: new Set([...motion.approved, refereeId]) };
    scene.state.motion = agreed;
    if (ceeTournamentMotionPending(scene, agreed).length > 0)
      return this.ctx.changed(runtime, matchId);
    await this.pass(runtime, matchId, agreed);
  }

  withdraw(
    runtime: CEETournamentRuntime,
    matchId: string,
    refereeId: string,
    motionId: string
  ): void {
    const motion = requireMotion(ceeTournamentSceneOf(this.ctx, runtime, matchId), motionId);
    if (motion.authorId !== refereeId) throw new AppError("FORBIDDEN", "只有提出的人可以撤回");
    this.end(runtime, matchId, motion, "withdrawn", refereeId);
  }

  private end(
    runtime: CEETournamentRuntime,
    matchId: string,
    motion: CEETournamentMotion,
    reason: CEETournamentMotionEnd,
    by: string | null
  ): void {
    const ended = { reason, by, at: this.ctx.now() };
    ceeTournamentMatchState(runtime, matchId).motion = { ...motion, ended };
    this.ctx.changed(runtime, matchId);
  }
  private async pass(
    runtime: CEETournamentRuntime,
    matchId: string,
    motion: CEETournamentMotion
  ): Promise<void> {
    const state = ceeTournamentMatchState(runtime, matchId);
    state.motion = null;
    try {
      await this.matches.rule(
        runtime,
        matchId,
        motion.ruling,
        signersOf(ceeTournamentSceneOf(this.ctx, runtime, matchId), motion),
        motion.authorId
      );
    } catch (error) {
      // 等题库的这段时间里可能已经有人提了新的一项，那就只把原因回给表态的人。
      if (state.motion === null) this.end(runtime, matchId, motion, "failed", null);
      throw error;
    }
  }

  // ---------- 局面变化 ----------

  /** 局面一变就重新核对：动作不再成立、或提出的人已经不是这一场的裁判，就此作废。 */
  refresh(scene: CEETournamentScene): void {
    const { roster, match, state, now } = scene;
    const { motion } = state;
    if (!isOpen(motion)) return;
    const eligible = ceeTournamentCrewOf(roster, match, "referee");
    if (eligible.some(({ id }) => id === motion.authorId) && this.holds(scene, motion)) return;
    state.motion = { ...motion, ended: { reason: "obsolete", by: null, at: now } };
  }
  /** 只是有人还没回来不算作废，等表态的这段时间里他可能就回来了。 */
  private holds(scene: CEETournamentScene, { ruling }: CEETournamentMotion): boolean {
    try {
      this.matches.requireRuling(scene, ruling);
      return true;
    } catch (error) {
      if (error instanceof AppError) return error.code === "MATCH_WAITING";
      throw error;
    }
  }

  due(runtime: CEETournamentRuntime, scene: CEETournamentScene): CEETournamentDue[] {
    const {
      match,
      state,
      refereeAttendance: { present, away },
      now,
    } = scene;
    const { motion } = state;
    if (!motion) return [];
    if (motion.ended) {
      const clear = () => {
        state.motion = null;
        this.ctx.changed(runtime, match.id);
      };
      return [{ at: motion.ended.at + ENDED_MS, run: clear }];
    }
    const expire = () => this.end(runtime, match.id, motion, "expired", null);
    const due: CEETournamentDue[] = [{ at: motion.expiresAt, run: expire }];
    const pending = ceeTournamentMotionPending(scene, motion);
    // 刚断开的裁判过了宽限就不再等他。
    for (const { id } of pending)
      if (!present.has(id))
        due.push({
          at: away.get(id)! + CEE_TOURNAMENT_GRACE_MS,
          run: () => this.ctx.changed(runtime, match.id),
        });
    // 要等的人都走了，剩下的都同意过，就算通过；一个裁判都不剩时先放着，等人回来或过时。
    if (pending.length === 0 && ceeTournamentPresentReferees(scene).length > 0)
      due.push({ at: now, run: () => this.passByAbsence(runtime, match.id, motion) });
    return due;
  }
  private passByAbsence(
    runtime: CEETournamentRuntime,
    matchId: string,
    motion: CEETournamentMotion
  ): void {
    this.pass(runtime, matchId, motion).catch((error: unknown) => {
      // 没有哪条命令在等结果，页面上会显示没能执行。
      this.ctx.logger?.warn("合议通过后没能执行", { matchId, error: String(error) });
    });
  }
}

function requireNoMotion({ state }: CEETournamentScene): void {
  if (isOpen(state.motion)) throw new AppError("MOTION_PENDING", "上一项裁决还在等其他裁判同意");
}
function requireMotion({ state }: CEETournamentScene, motionId: string): CEETournamentMotion {
  if (!isOpen(state.motion) || state.motion.id !== motionId)
    throw new AppError("MOTION_NOT_FOUND", "这项裁决已经有了结果");
  return state.motion;
}
