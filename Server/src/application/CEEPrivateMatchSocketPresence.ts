export interface CEEPrivateMatchPresenceOptions {
  readonly disconnectGraceMs?: number;
  readonly heartbeatMs?: number;
  readonly leaseMs?: number;
}

interface SeatPresence {
  readonly notify: (online: boolean) => void;
  readonly tabs: Set<string>;
  leave?: ReturnType<typeof setTimeout>;
}

/** Ref-count authenticated roster seats, isolated by stable match ID. */
export class CEEPrivateMatchSocketPresence {
  readonly disconnectGraceMs: number;
  readonly heartbeatMs: number;
  readonly leaseMs: number;
  private readonly seats = new Map<string, SeatPresence>();

  constructor(options: CEEPrivateMatchPresenceOptions = {}) {
    this.disconnectGraceMs = options.disconnectGraceMs ?? 750;
    this.heartbeatMs = options.heartbeatMs ?? 8_000;
    this.leaseMs = options.leaseMs ?? 25_000;
    if (
      ![this.disconnectGraceMs, this.heartbeatMs, this.leaseMs].every(Number.isSafeInteger) ||
      this.disconnectGraceMs < 0 ||
      this.disconnectGraceMs > 30_000 ||
      this.heartbeatMs < 10 ||
      this.leaseMs <= this.heartbeatMs ||
      this.leaseMs > 120_000
    )
      throw new RangeError("Invalid private match presence settings");
  }

  join(matchId: string, seatId: string, notify: (online: boolean) => void): () => void {
    const key = JSON.stringify([matchId, seatId]);
    const tab = crypto.randomUUID();
    let entry = this.seats.get(key);
    if (entry) {
      clearTimeout(entry.leave);
      entry.leave = undefined;
    } else {
      entry = { tabs: new Set(), notify };
      this.seats.set(key, entry);
      try {
        notify(true);
      } catch (error) {
        this.seats.delete(key);
        throw error;
      }
    }
    const current = entry;
    current.tabs.add(tab);
    return () => {
      if (!current.tabs.delete(tab) || current.tabs.size > 0 || this.seats.get(key) !== current)
        return;
      const leave = () => {
        if (current.tabs.size > 0 || this.seats.get(key) !== current) return;
        this.seats.delete(key);
        current.notify(false);
      };
      if (this.disconnectGraceMs === 0) leave();
      else {
        current.leave = setTimeout(leave, this.disconnectGraceMs);
        current.leave.unref?.();
      }
    };
  }
}
