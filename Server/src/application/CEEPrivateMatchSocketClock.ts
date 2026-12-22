/** Trusted, server-calculated one-shot clock wake. Absolute event key distinguishes deadline revisions. */
export interface CEEPrivateMatchTimerWake {
  readonly roundId: string;
  readonly at: number;
  readonly delayMs: number;
}

interface Lease {
  readonly seatId: string;
  readonly authorized: () => Promise<boolean>;
}

interface ClockSource {
  readonly identity?: object;
  readWake(onlineSeatIds: readonly string[]): CEEPrivateMatchTimerWake | null;
  runWake(roundId: string, at: number): void;
}

const identity = (source: ClockSource) => source.identity ?? source;

interface MatchClock {
  readonly members: Set<Lease>;
  wake?: CEEPrivateMatchTimerWake;
  source: ClockSource;
  timer?: ReturnType<typeof setTimeout>;
  verifying?: boolean;
  lastFired?: CEEPrivateMatchTimerWake;
}

/**
 * One server timer per connected timed match. No sockets, no eligible seat, or no current
 * native deadline means no timer. Never accepts a client deadline or round to drive a wake.
 */
export class CEEPrivateMatchSocketClock {
  private readonly clocks = new Map<string, MatchClock>();

  attach(matchId: string, lease: Lease, source: ClockSource): () => void {
    const existing = this.clocks.get(matchId);
    const sameGeneration = existing && identity(existing.source) === identity(source);
    if (existing && !sameGeneration) clearTimeout(existing.timer);
    const clock: MatchClock = sameGeneration ? existing : { members: new Set(), source };
    this.clocks.set(matchId, clock);
    clock.members.add(lease);
    this.refresh(matchId, source);
    return () => {
      if (!clock.members.delete(lease) || this.clocks.get(matchId) !== clock) return;
      this.refresh(matchId);
    };
  }

  refresh(matchId: string, source?: ClockSource): void {
    const clock = this.clocks.get(matchId);
    if (!clock) return;
    if (!clock.members.size) {
      clearTimeout(clock.timer);
      this.clocks.delete(matchId);
      return;
    }
    if (source) {
      if (identity(source) !== identity(clock.source)) return;
      clock.source = source;
    }
    if (clock.verifying) return;

    let wake: CEEPrivateMatchTimerWake | null;
    try {
      wake = clock.source.readWake([...new Set([...clock.members].map(({ seatId }) => seatId))]);
    } catch {
      wake = null;
    }
    if (wake && clock.timer && clock.wake?.roundId === wake.roundId && clock.wake.at === wake.at)
      return;
    clearTimeout(clock.timer);
    clock.timer = undefined;
    clock.wake = undefined;
    if (!wake || !Number.isFinite(wake.delayMs) || !Number.isSafeInteger(wake.at)) return;
    if (
      wake.delayMs <= 0 &&
      clock.lastFired?.roundId === wake.roundId &&
      clock.lastFired.at === wake.at
    )
      return;
    clock.wake = wake;
    clock.timer = setTimeout(
      () => void this.fire(matchId, clock, wake),
      Math.min(2_147_483_647, Math.max(1, wake.delayMs))
    );
    clock.timer.unref?.();
  }

  private async fire(matchId: string, clock: MatchClock, wake: CEEPrivateMatchTimerWake) {
    if (this.clocks.get(matchId) !== clock || clock.wake !== wake) return;
    clock.timer = undefined;
    clock.verifying = true;
    try {
      const candidates = await Promise.all(
        [...clock.members].map(async (lease) => ({
          lease,
          allowed: await lease.authorized().catch(() => false),
        }))
      );
      if (this.clocks.get(matchId) !== clock) return;
      for (const { lease, allowed } of candidates) if (!allowed) clock.members.delete(lease);
      const seats = [
        ...new Set(
          candidates
            .filter(({ lease, allowed }) => allowed && clock.members.has(lease))
            .map(({ lease }) => lease.seatId)
        ),
      ];
      if (seats.length) {
        const current = clock.source.readWake(seats);
        if (current?.roundId === wake.roundId && current.at === wake.at && current.delayMs <= 0) {
          clock.lastFired = wake;
          clock.source.runWake(wake.roundId, wake.at);
        }
      }
    } catch {
      // A stale or poisoned durable source does not publish or advance. A fresh connection rechecks it.
    } finally {
      clock.verifying = false;
      if (this.clocks.get(matchId) === clock) this.refresh(matchId);
    }
  }
}
