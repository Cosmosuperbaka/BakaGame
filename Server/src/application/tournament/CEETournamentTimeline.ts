// ==================== 赛事：时间线 ====================
// 一场对局到点要做的事只在各模块的 `due` 里列一遍，定时唤醒与补跑都照着它做。
import type { CEETournamentMatches } from "./CEETournamentMatches";
import type { CEETournamentMotions } from "./CEETournamentMotions";
import {
  ceeTournamentSceneOf,
  ceeTournamentWindowOf,
  type CEETournamentMatchContext,
  type CEETournamentDue,
  type CEETournamentRuntime,
  type CEETournamentScene,
} from "./CEETournamentRuntime";

/** 一次唤醒最多连做几件事：正常只有一两件，设上限是不让意外的死循环拖住整个进程。 */
const MAX_STEPS = 64;

export class CEETournamentTimeline {
  constructor(
    private readonly ctx: CEETournamentMatchContext,
    private readonly matches: CEETournamentMatches,
    private readonly motions: CEETournamentMotions
  ) {}

  private dueOf(runtime: CEETournamentRuntime, scene: CEETournamentScene): CEETournamentDue[] {
    return [
      ...this.matches.due(runtime, scene),
      ...this.motions.due(runtime, scene),
      ...(scene.practice?.bots.due(scene) ?? []),
    ];
  }

  /** 局面变了：重算两个倒数与合议。 */
  refresh(runtime: CEETournamentRuntime, matchId: string): CEETournamentScene {
    const scene = ceeTournamentSceneOf(this.ctx, runtime, matchId);
    this.matches.refresh(scene);
    this.motions.refresh(scene);
    return scene;
  }

  /** 把到点的事按先后做完；开放时段变了也要让页面知道。 */
  advance(runtime: CEETournamentRuntime, matchId: string): void {
    if (this.ctx.stopping) return;
    for (let step = 0; step < MAX_STEPS; step++) {
      const scene = ceeTournamentSceneOf(this.ctx, runtime, matchId);
      const [next] = this.dueOf(runtime, scene)
        .filter((due) => due.at <= scene.now)
        .sort((left, right) => left.at - right.at);
      if (next) {
        next.run();
        continue;
      }
      const { match, state, now } = scene;
      if (ceeTournamentWindowOf(match, state.play, now) !== state.window)
        this.ctx.changed(runtime, matchId);
      return;
    }
    throw new Error("对局推进没有停下来");
  }

  /** 下次要醒来的时刻；没有要等的事为 null。 */
  nextWakeAt(runtime: CEETournamentRuntime, matchId: string): number | null {
    const scene = ceeTournamentSceneOf(this.ctx, runtime, matchId);
    const { match, state, now } = scene;
    const edges = match.result ? [] : [match.draft.startAt, match.draft.endAt];
    const times = [
      ...edges.filter((at) => at > now),
      ...this.dueOf(runtime, scene).map((due) => due.at),
    ];
    return times.length > 0 ? Math.max(Math.min(...times), state.retryAt) : null;
  }
}
