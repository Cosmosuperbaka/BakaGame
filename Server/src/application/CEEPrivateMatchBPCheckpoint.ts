import type { CEEPrivateMatchAccess } from "./CEEPrivateMatchAccess";
import type { CEECheckpointStore } from "../infrastructure/CEECheckpointStore";
import {
  createCEESeriesBP,
  getCEESeriesBPView,
  openCEESeriesBPQuestion,
  recordCEESeriesBPAccepted,
  settleCEESeriesBPQuestion,
  type CEESeriesBPCatalog,
} from "../domain/CEESeriesBP";

type Event =
  | { kind: "open"; questionId: string; answerId: number }
  | { kind: "stage"; questionId: string; seatId: string; characterId: number }
  | { kind: "settle"; questionId: string };

type Seat = { readonly seatId: string; readonly teamId?: string };
const unit = (s: Seat) => (s.teamId === undefined ? `seat:${s.seatId}` : `team:${s.teamId}`);
const MAX_EVENTS = 10_000;

/** Isolated durable BP command fixture. No live room, transport or game scoring is mutated. */
export class CEEPrivateMatchBPCheckpoint {
  private readonly seats: ReadonlyMap<string, string>;
  private readonly identity: string;

  constructor(
    readonly matchId: string,
    private readonly access: Pick<CEEPrivateMatchAccess, "withAccess">,
    private readonly store: Pick<CEECheckpointStore, "read" | "write">,
    private readonly catalog: CEESeriesBPCatalog,
    seats: readonly Seat[],
    private readonly resetEvery?: number
  ) {
    this.seats = new Map(seats.map((s) => [s.seatId, unit(s)]));
    if (this.seats.size !== seats.length) throw new TypeError("Duplicate seat");
    this.identity = JSON.stringify([
      matchId,
      catalog.version,
      resetEvery ?? null,
      [...this.seats].sort(),
    ]);
    this.replay([]);
  }

  private replay(events: Event[]) {
    let state = createCEESeriesBP({
      entrantIds: [...new Set(this.seats.values())],
      catalogVersion: this.catalog.version,
      resetEvery: this.resetEvery,
    });
    let answerId: number | null = null;
    for (const event of events) {
      switch (event.kind) {
        case "open":
          if (answerId !== null || !Number.isSafeInteger(event.answerId) || event.answerId < 1)
            throw new Error("Invalid question opening");
          state = openCEESeriesBPQuestion(state, event);
          answerId = event.answerId;
          break;
        case "stage": {
          const entrantId = this.seats.get(event.seatId);
          if (!entrantId || answerId === null) throw new Error("Invalid staging seat or phase");
          state = recordCEESeriesBPAccepted(
            state,
            { ...event, entrantId, exact: event.characterId === answerId },
            this.catalog
          );
          break;
        }
        case "settle":
          if (answerId === null || state.active?.id !== event.questionId)
            throw new Error("Invalid settlement");
          state = settleCEESeriesBPQuestion(state, event);
          answerId = null;
          break;
        default:
          throw new Error("Invalid BP checkpoint operation");
      }
    }
    return state;
  }

  private load() {
    const row = this.store.read(this.matchId);
    const parsed = row ? JSON.parse(row.snapshotJson) : { identity: this.identity, events: [] };
    if (
      !parsed ||
      parsed.identity !== this.identity ||
      !Array.isArray(parsed.events) ||
      parsed.events.length > MAX_EVENTS
    )
      throw new Error("Incompatible BP checkpoint");
    const events: Event[] = parsed.events;
    return { revision: row?.revision ?? 0, events, state: this.replay(events) };
  }

  private append(event: Event, guard?: (activeId: string | null) => boolean) {
    const { revision, events, state } = this.load();
    if (guard && !guard(state.active?.id ?? null)) return false;
    if (
      event.kind === "settle" &&
      Object.hasOwn(state.retired, event.questionId) &&
      state.retired[event.questionId] === "settled"
    )
      return true;
    if (events.length >= MAX_EVENTS) throw new Error("BP checkpoint budget exceeded");
    const next = [...events, event];
    this.replay(next);
    return this.store.write(this.matchId, {
      expectedRevision: revision,
      snapshotJson: JSON.stringify({ identity: this.identity, events: next }),
    }).ok;
  }

  /** Trusted answer chosen by server, never supplied by an external player. */
  open(questionId: string, answerId: number, guard?: (activeId: string | null) => boolean) {
    return this.append({ kind: "open", questionId, answerId }, guard);
  }

  /** Call only for a guess accepted by private native validation. */
  async stage(
    headers: Headers,
    questionId: string,
    characterId: number,
    guard?: (activeId: string | null) => boolean
  ) {
    const result = await this.access.withAccess(headers, this.matchId, "play", (grant) => {
      if (grant.role !== "player" || this.seats.get(grant.seatId) !== unit(grant)) return false;
      return this.append({ kind: "stage", questionId, seatId: grant.seatId, characterId }, guard);
    });
    return result.ok && result.value;
  }

  async settle(headers: Headers, questionId: string, guard?: (activeId: string | null) => boolean) {
    const result = await this.access.withAccess(headers, this.matchId, "officiate", () =>
      this.append({ kind: "settle", questionId }, guard)
    );
    return result.ok && result.value;
  }

  view() {
    return getCEESeriesBPView(this.load().state);
  }
}
