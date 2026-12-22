import {
  cancelCEESeriesBPQuestion,
  checkCEESeriesBPGuess,
  createCEESeriesBP,
  getCEESeriesBPView,
  openCEESeriesBPQuestion,
  recordCEESeriesBPAccepted,
  resetCEESeriesBP,
  settleCEESeriesBPQuestion,
  type CEESeriesBPCatalog,
  type CEESeriesBPView,
} from "../domain/CEESeriesBP";
import type { CEEMatchRosterGrant } from "../domain/CEEMatchRoster";
import type { CEEPrivateMatchAccess } from "./CEEPrivateMatchAccess";

type Player = Extract<CEEMatchRosterGrant, { role: "player" }>;
const unit = ({ seatId, teamId }: Pick<Player, "seatId" | "teamId">) =>
  teamId === undefined ? `seat:${seatId}` : `team:${teamId}`;

/** One ledger per stable match, independent of transient room/socket identity. In-memory only. */
export class CEEPrivateMatchBP {
  private state;
  private lastOpening?: CEESeriesBPView;
  private readonly units;
  private readonly rosterTeams: ReadonlyMap<string, string | undefined>;
  private question: { readonly id: string; readonly answerId: number } | null = null;

  constructor(
    readonly matchId: string,
    private readonly access: Pick<CEEPrivateMatchAccess, "withAccess">,
    private readonly catalog: CEESeriesBPCatalog,
    seats: readonly Pick<Player, "seatId" | "teamId">[],
    resetEvery?: number,
    individual = false
  ) {
    this.rosterTeams = new Map(seats.map((seat) => [seat.seatId, seat.teamId]));
    this.units = new Map(
      seats.map((seat) => [seat.seatId, unit(individual ? { seatId: seat.seatId } : seat)])
    );
    if (this.units.size !== seats.length) throw new TypeError("Duplicate BP seat");
    this.state = createCEESeriesBP({
      entrantIds: [...new Set(this.units.values())],
      catalogVersion: catalog.version,
      resetEvery,
    });
  }

  /** Internal trusted snapshot only; never return this whole cross-team view to players. */
  view() {
    return getCEESeriesBPView(this.state);
  }

  /** Public, question-start lower bound. A closed but unrevealed question never exposes
   * a staged series title through this side channel, even after replay or room reload. */
  duelOpeningBP(teams: readonly [string, string], settled: number, epoch: number) {
    const current = this.view();
    if (
      current.resetEpoch !== epoch ||
      current.settledQuestions !== settled ||
      current.catalogVersion !== this.catalog.version ||
      teams[0] === teams[1] ||
      current.entrantIds.length !== 2
    )
      return undefined;
    const key = (team: string) => "team:" + team;
    if (!teams.every((t) => current.entrantIds.includes(key(t)))) return undefined;
    const baseline = this.lastOpening?.resetEpoch === epoch ? this.lastOpening : undefined;
    const side = (team: string) => {
      const locked = baseline?.lockedSeriesByEntrant[key(team)] ?? [];
      const names: string[] = [],
        recent: (string | null)[] = [];
      // settleCEESeriesBPQuestion merges [previous, first-accepted] into an insertion-ordered
      // Set. Replay preserves that order; using an already locked exact answer never bumps it.
      for (let i = locked.length - 1; i >= 0; i--) {
        const label = this.catalog.displayNameForSeries?.(locked[i]!);
        const name =
          label && label === label.trim() && label.length <= 80 && !/[\p{Cc}\p{Cf}]/u.test(label)
            ? label
            : null;
        if (name !== null) names.push(name);
        if (recent.length < 3) recent.push(name);
      }
      return { count: locked.length, names, recent };
    };
    return { epoch, sides: [side(teams[0]), side(teams[1])] as const };
  }

  /** Called with the answer chosen by the native server, never user payload. */
  open(id: string, answerId: number) {
    if (!Number.isSafeInteger(answerId) || answerId < 1) throw new TypeError("Invalid answer");
    if (this.question?.id === id && this.question.answerId !== answerId)
      throw new Error("Question answer cannot change");
    this.state = openCEESeriesBPQuestion(this.state, { questionId: id });
    this.lastOpening = this.view();
    this.question = { id, answerId };
  }

  async submit(
    headers: Headers,
    questionId: string,
    characterId: number,
    acceptNative: (seatId: string, characterId: number) => boolean,
    committed?: () => void
  ): Promise<boolean> {
    const result = await this.access.withAccess(
      headers,
      this.matchId,
      "play",
      (grant) =>
        grant.role === "player" &&
        this.acceptTrusted(grant, questionId, characterId, acceptNative, committed)
    );
    return result.ok && result.value;
  }

  /** Internal authoritative seat; runtime replay never accepts a browser's grant. */
  acceptTrusted(
    grant: Pick<Player, "seatId" | "teamId">,
    questionId: string,
    characterId: number,
    acceptNative: (seatId: string, characterId: number) => boolean,
    committed?: () => void
  ) {
    if (this.question?.id !== questionId) return false;
    const entrantId = this.units.get(grant.seatId);
    if (!entrantId || this.rosterTeams.get(grant.seatId) !== grant.teamId) return false;
    const input = {
      questionId,
      entrantId,
      characterId,
      exact: characterId === this.question.answerId,
    };
    if (!checkCEESeriesBPGuess(this.state, input, this.catalog).allowed) return false;
    const next = recordCEESeriesBPAccepted(this.state, input, this.catalog);
    if (acceptNative(grant.seatId, characterId) !== true) return false;
    this.state = next;
    committed?.();
    return true;
  }

  close(questionId: string, settled: boolean) {
    const close = settled ? settleCEESeriesBPQuestion : cancelCEESeriesBPQuestion;
    this.state = close(this.state, { questionId });
    if (this.question?.id === questionId) this.question = null;
  }

  reset() {
    this.state = resetCEESeriesBP(this.state);
  }
}
