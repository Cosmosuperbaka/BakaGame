import { getCEEMatchLifecycleView, type CEEMatchLifecycle } from "../domain/CEEMatchLifecycle";
import type { CEEPrivateMatchAccess } from "./CEEPrivateMatchAccess";
import type { CEEPrivateMatchBPCheckpoint } from "./CEEPrivateMatchBPCheckpoint";

/**
 * Local orchestration only. Lifecycle supplies the schedule; the checkpoint supplies
 * the authoritative active question for this fixture. No gameplay state is persisted here.
 */
export class CEEPrivateMatchRound {
  constructor(
    private readonly access: Pick<CEEPrivateMatchAccess, "withAccess">,
    private readonly checkpoint: CEEPrivateMatchBPCheckpoint,
    private readonly readLifecycle: (matchId: string) => CEEMatchLifecycle | null,
    private readonly now: () => number = Date.now
  ) {}

  private phase(activeId: string | null) {
    const lifecycle = this.readLifecycle(this.checkpoint.matchId);
    if (!lifecycle || lifecycle.matchId !== this.checkpoint.matchId) return null;
    // The archive/drain calculation only uses active presence; no timing is reconstructed.
    const active = activeId ? { id: activeId, startedAt: lifecycle.startAt } : null;
    return getCEEMatchLifecycleView({ ...lifecycle, active }, this.now()).phase;
  }

  async open(headers: Headers, questionId: string, trustedAnswerId: number) {
    const result = await this.access.withAccess(headers, this.checkpoint.matchId, "officiate", () =>
      this.checkpoint.open(
        questionId,
        trustedAnswerId,
        (activeId) => activeId === null && this.phase(activeId) === "open"
      )
    );
    return result.ok && result.value;
  }

  /** Invoked only after trusted native guess validation; receives no exact-match flag. */
  stage(headers: Headers, questionId: string, acceptedCharacterId: number) {
    return this.checkpoint.stage(
      headers,
      questionId,
      acceptedCharacterId,
      (activeId) => activeId === questionId && this.phase(activeId) === "open"
    );
  }

  settle(headers: Headers, questionId: string) {
    return this.checkpoint.settle(headers, questionId, (activeId) => {
      const phase = this.phase(activeId);
      return phase === "open" || (phase === "draining" && activeId === questionId);
    });
  }
}
