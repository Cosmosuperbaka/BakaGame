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
} from "../domain/CEESeriesBP";
import type { CEEMatchRosterGrant } from "../domain/CEEMatchRoster";
import type { CEEPrivateMatchAccess } from "./CEEPrivateMatchAccess";

type Player = Extract<CEEMatchRosterGrant, { role: "player" }>;
const unit = ({ seatId, teamId }: Pick<Player, "seatId" | "teamId">) =>
  teamId === undefined ? `seat:${seatId}` : `team:${teamId}`;

/** One ledger per stable match, independent of transient room/socket identity. In-memory only. */
export class CEEPrivateMatchBP {
  private state;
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

  /** Called with the answer chosen by the native server, never user payload. */
  open(id: string, answerId: number) {
    if (!Number.isSafeInteger(answerId) || answerId < 1) throw new TypeError("Invalid answer");
    if (this.question?.id === id && this.question.answerId !== answerId)
      throw new Error("Question answer cannot change");
    this.state = openCEESeriesBPQuestion(this.state, { questionId: id });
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
