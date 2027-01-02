// 模拟选手只决定何时猜、猜谁。次数、同步轮次、作品 BP、反馈和计分仍走选手的提交入口。
import { canCEETournamentGuess } from "../../domain/tournament/CEETournamentPlayFlow";
import {
  ceeTournamentEntrantOf,
  type CEETournamentPlay,
} from "../../domain/tournament/CEETournamentPlay";
import { AppError } from "../../domain/Errors";
import { createDefaultCEESettings } from "../../shared/CEEDefaults";
import type { CEETournamentMatches } from "./CEETournamentMatches";
import type {
  CEETournamentDue,
  CEETournamentMatchContext,
  CEETournamentRuntime,
  CEETournamentScene,
} from "./CEETournamentRuntime";

interface Turn {
  readonly number: number;
  readonly syncRound: number;
  readonly at: number;
  pending: boolean;
}

/** 同时到点的席位分批取角色，避免大队伍一齐请求题库。 */
const MAX_PENDING = 4;

export class CEETournamentPracticeBots {
  private readonly turns = new Map<string, Turn>();

  constructor(
    private readonly ctx: CEETournamentMatchContext,
    private readonly runtime: CEETournamentRuntime,
    private readonly matches: CEETournamentMatches
  ) {}

  /** 只在轮到时开始等；暂停、换题、撤掉模拟选手都撤销尚未落下的作答。 */
  refresh({ state: { play }, match, now, practice }: CEETournamentScene): void {
    const active = new Set<string>();
    if (play && !match.result) {
      for (const { memberId } of play.frozen.seats) {
        if (!practice?.isBot(memberId) || !canCEETournamentGuess(play, memberId)) continue;
        active.add(memberId);
        const number = play.question!.number;
        const syncRound = play.room.round!.syncRound;
        const known = this.turns.get(memberId);
        if (known?.number === number && known.syncRound === syncRound) continue;
        const at = now + 2_000 + Math.floor(this.ctx.random() * 4_000);
        this.turns.set(memberId, { number, syncRound, at, pending: false });
      }
    }
    for (const id of this.turns.keys()) if (!active.has(id)) this.turns.delete(id);
  }

  due({ match, state, now }: CEETournamentScene): CEETournamentDue[] {
    const waiting = [...this.turns].filter(([, turn]) => !turn.pending);
    const available = MAX_PENDING - (this.turns.size - waiting.length);
    if (!waiting.length || available <= 0) return [];
    const at = Math.min(...waiting.map(([, turn]) => turn.at));
    return [
      {
        at,
        run: () => {
          for (const [id, turn] of waiting
            .filter(([, turn]) => turn.at <= now)
            .slice(0, available)) {
            turn.pending = true;
            void this.submit(match.id, id, turn, state.play!);
          }
        },
      },
    ];
  }

  private async submit(
    matchId: string,
    seatId: string,
    turn: Turn,
    play: CEETournamentPlay
  ): Promise<void> {
    const { ctx, runtime } = this;
    const current = () => !ctx.stopping && this.turns.get(seatId) === turn;
    try {
      const characterId = await this.choose(play, seatId);
      if (current())
        await this.matches.guess(
          runtime,
          matchId,
          seatId,
          { number: turn.number, characterId },
          current
        );
    } catch (error) {
      // 队友先猜、同步换轮或席位变化都很常见。题库偶尔失败也只重排这一次作答。
      if (current() && !(error instanceof AppError))
        ctx.logger?.warn("练习房模拟选手作答失败", { matchId, seatId });
    } finally {
      if (current()) {
        this.turns.delete(seatId);
        ctx.changed(runtime, matchId);
      }
    }
  }

  private async choose(play: CEETournamentPlay, seatId: string): Promise<number> {
    const { data, random, now } = this.ctx;
    const { answer, guesses } = play.room.round!;
    const entrantId = ceeTournamentEntrantOf(play, seatId);
    const tried = new Set(
      guesses
        .filter(({ id }) => play.question!.marks.get(id)!.entrantId === entrantId)
        .map(({ character }) => character.id)
    );
    const chance = random();
    if (chance < 0.12) return answer.id;
    const work = answer.appearances[0];
    if (chance < 0.3 && work) {
      // 保留模拟选手原有的候选范围，玩家浏览完整名册不影响练习难度。
      const cast = (await data.getSubjectCharacters(work.id, 50)).filter(
        ({ id }) => id !== answer.id && !tried.has(id)
      );
      if (cast.length) return cast[Math.floor(random() * cast.length)]!.id;
    }
    // 猜测不受出题范围限制。小题库只抽到猜过的角色时直接猜答案，不在一次行动里反复抽。
    const settings = createDefaultCEESettings(new Date(now()).getFullYear());
    const { id } = await data.chooseRandomCharacter(settings, random);
    return tried.has(id) ? answer.id : id;
  }
}
