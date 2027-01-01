// ==================== 赛事：对局回放 ====================
// 打完的对局把日志从头重放一遍，逐题记下开题前、每一步与打完之后的样子，画面照现场那一套画。
// 回放沿用公开观众身份。有了赛果才能查看全部作答与答案，不靠 X 光来取得权限。
import type {
  CEETournamentLogStep,
  CEETournamentMatchLog,
  CEETournamentMatchStats,
  CEETournamentQuestionLog,
} from "../../shared/CEETournament";
import type { CEETournamentEvent } from "../../domain/tournament/CEETournamentEvents";
import {
  createCEETournamentPlay,
  type CEETournamentPlay,
} from "../../domain/tournament/CEETournamentPlay";
import { applyCEETournamentEvent } from "../../domain/tournament/CEETournamentPlayFlow";
import type { CEETournamentMatchRecord } from "../../domain/tournament/CEETournamentRecord";
import { AppError } from "../../domain/Errors";
import { describeError } from "../../infrastructure/EventLogger";
import {
  ceeTournamentEntrantViews,
  ceeTournamentMatchScope,
  ceeTournamentMatchView,
  type CEETournamentMatchViewer,
} from "./CEETournamentMatchView";
import {
  ceeTournamentSceneOf,
  ceeTournamentStatsOf,
  type CEETournamentMatchContext,
  type CEETournamentRuntime,
  type CEETournamentScene,
} from "./CEETournamentRuntime";

const AUDIENCE: CEETournamentMatchViewer = {
  role: {
    memberId: null,
    seatId: null,
    duties: [],
    manage: false,
    referee: false,
    director: false,
  },
  clientIssue: null,
};
const STEP_OF: Partial<Record<CEETournamentEvent["type"], CEETournamentLogStep["type"]>> = {
  guessed: "guess",
  elapsed: "elapsed",
  paused: "paused",
  resumed: "resumed",
};

export interface CEETournamentReplay {
  readonly log: CEETournamentMatchLog;
  readonly questions: ReadonlyMap<number, CEETournamentQuestionLog>;
}

/** 正在记的一题。 */
interface Draft {
  readonly startedAt: number;
  readonly before: CEETournamentQuestionLog["before"];
  readonly steps: CEETournamentLogStep[];
  entrants: CEETournamentQuestionLog["before"]["entrants"];
}

export function projectCEETournamentReplay(
  scene: CEETournamentScene,
  events: readonly CEETournamentEvent[],
  stats: CEETournamentMatchStats | null
): CEETournamentReplay {
  const { match } = scene;
  const play = createCEETournamentPlay(match.id, match.frozen!, events[0]!.at);
  // 回放只重现日志里的内容，不能把现场还留着的聊天带进共享缓存。
  const replayScene = { ...scene, state: { ...scene.state, play, resume: null, chat: [] } };
  const scopeNow = () => ceeTournamentMatchScope(replayScene, stats);
  const questions = new Map<number, CEETournamentQuestionLog>();
  const summaries: CEETournamentMatchLog["questions"] = [];

  const finish = (draft: Draft, { question }: CEETournamentPlay) => {
    const scope = scopeNow();
    const view = ceeTournamentMatchView(scope, AUDIENCE);
    const { number, phase } = question!;
    questions.set(number, {
      number,
      question: view.question!,
      sealed: view.question!.guesses.flatMap(({ id, correct }) => (correct ? [id] : [])),
      before: draft.before,
      after: { board: view.board, entrants: view.entrants },
      steps: draft.steps,
    });
    summaries.push({
      number,
      game: draft.before.board.game,
      scores: draft.before.board.rows.map(({ score }) => score),
      startedAt: draft.startedAt,
      endedAt: play.lastAt,
      // 整场被裁定时还没答完的那一题同样不计分。
      voided: phase !== "settled",
    });
  };

  let draft: Draft | null = null;
  for (const event of events) {
    applyCEETournamentEvent(play, event);
    play.xray = true;
    if (event.type === "started") {
      const scope = scopeNow();
      const entrants = ceeTournamentEntrantViews(scope, AUDIENCE);
      const before = { board: scope.board, entrants };
      draft = { startedAt: event.at, before, steps: [], entrants };
      continue;
    }
    if (!draft) continue;
    const type = STEP_OF[event.type];
    if (type) {
      const entrants = ceeTournamentEntrantViews(scopeNow(), AUDIENCE);
      const { entrants: earlier } = draft;
      const changed = entrants.filter(
        ({ status, attempts }, index) =>
          status !== earlier[index]!.status || attempts !== earlier[index]!.attempts
      );
      draft.steps.push({
        type,
        at: event.at,
        entrants: changed.map(({ id, status, attempts, bans }) => ({
          id,
          status,
          attempts,
          ...(play.question!.independentBans && { bans }),
        })),
      });
      draft.entrants = entrants;
    }
    if (play.question!.phase === "guessing") continue;
    finish(draft, play);
    draft = null;
  }
  if (draft) finish(draft, play);
  return {
    log: {
      // 每一题的作答另取，这里不重复带最后一题的。
      match: { ...ceeTournamentMatchView(scopeNow(), AUDIENCE), question: null },
      questions: summaries,
    },
    questions,
  };
}

/** 留着最近放映过的几场。 */
const KEPT_REPLAYS = 8;

interface KeptReplay {
  readonly match: CEETournamentMatchRecord;
  readonly replay: Promise<CEETournamentReplay>;
}

/** 打完的对局日志不会再变：推演一次留着，翻题时不重复读库。 */
export class CEETournamentReplays {
  private readonly kept = new Map<string, KeptReplay>();

  constructor(private readonly ctx: CEETournamentMatchContext) {}

  /** `beforeRead` 只在真要读库时调用，用来查次数限制；它抛错就不读。 */
  open(
    runtime: CEETournamentRuntime,
    match: CEETournamentMatchRecord,
    beforeRead: () => void
  ): Promise<CEETournamentReplay> {
    const { id } = match;
    let entry = this.kept.get(id);
    // 改判会换掉这一场的记录，回放里的赛果跟着换。
    if (entry?.match !== match) {
      beforeRead();
      const replay = this.read(runtime, match);
      entry = { match, replay };
      replay.catch(() => {
        if (this.kept.get(id)?.replay === replay) this.kept.delete(id);
      });
    }
    // 重新放到末尾，最久没看的那场先让位。
    this.kept.delete(id);
    this.kept.set(id, entry);
    for (const oldest of this.kept.keys()) {
      if (this.kept.size <= KEPT_REPLAYS) break;
      this.kept.delete(oldest);
    }
    return entry.replay;
  }

  private async read(
    runtime: CEETournamentRuntime,
    { id }: CEETournamentMatchRecord
  ): Promise<CEETournamentReplay> {
    try {
      // 刚打完就来看时，最后几步可能还在往库里写。
      await this.ctx.journal.settled(runtime.record.id);
      const events = await this.ctx.store.events(id);
      const scene = ceeTournamentSceneOf(this.ctx, runtime, id);
      const stats = ceeTournamentStatsOf(runtime, scene.match, scene.state.play);
      return projectCEETournamentReplay(scene, events, stats);
    } catch (error) {
      this.ctx.logger?.error("赛事对局回放读取失败", {
        tournamentId: runtime.record.id,
        matchId: id,
        ...describeError(error),
      });
      throw new AppError("TOURNAMENT_UNAVAILABLE", "对局记录暂时读不出来，请稍后再试");
    }
  }
}
