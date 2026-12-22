type QuestionKind = "settled" | "canceled";
type SeriesByEntrant = Readonly<Record<string, readonly string[]>>;

export interface CEESeriesBPCatalog {
  readonly version: string;
  /** Authoritative series key for this immutable catalog version; missing data is undefined. */
  seriesKeyFor(characterId: number): string | undefined;
  /** Vetted display metadata from the same pinned source. No lookup by guessed character. */
  displayNameForSeries?(key: string): string | undefined;
}

export interface CEESeriesBPInput {
  readonly questionId: string;
  readonly entrantId: string;
  readonly characterId: number;
  /** Trusted native answer-ID comparison, never a client claim. */
  readonly exact: boolean;
}

interface OpenQuestion {
  readonly id: string;
  readonly locked: SeriesByEntrant;
  readonly accepted: SeriesByEntrant;
}

export interface CEESeriesBPState {
  readonly entrantIds: readonly string[];
  readonly catalogVersion: string;
  readonly resetEvery: number | null;
  readonly settledQuestions: number;
  readonly settledSinceReset: number;
  readonly resetEpoch: number;
  readonly lockedSeriesByEntrant: SeriesByEntrant;
  readonly active: OpenQuestion | null;
  readonly retired: Readonly<Record<string, QuestionKind>>;
}

export interface CEESeriesBPView {
  readonly entrantIds: readonly string[];
  readonly catalogVersion: string;
  readonly resetEvery: number | null;
  readonly activeQuestionId: string | null;
  readonly settledQuestions: number;
  readonly settledSinceReset: number;
  readonly resetEpoch: number;
  /** Server-side observation for the match; only committed locks, never live acceptances. */
  readonly lockedSeriesByEntrant: SeriesByEntrant;
}

export type CEESeriesBPDecision =
  | { readonly allowed: true; readonly reason: "available" | "unknown-series" | "exact-exception" }
  | { readonly allowed: false; readonly reason: "series-banned" };

const id = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 128 && value.trim() === value;
const requireId = (value: string, label: string) => {
  if (!id(value)) throw new TypeError(`Invalid ${label}`);
};

const stringList = (values: Iterable<string>): readonly string[] => Object.freeze([...values]);
const empty = (entrants: readonly string[]): SeriesByEntrant =>
  Object.freeze(Object.fromEntries(entrants.map((entrantId) => [entrantId, stringList([])])));

export function createCEESeriesBP({
  entrantIds,
  catalogVersion,
  resetEvery = null,
}: {
  entrantIds: readonly string[];
  catalogVersion: string;
  resetEvery?: number | null;
}): CEESeriesBPState {
  requireId(catalogVersion, "catalog version");
  if (
    !Array.isArray(entrantIds) ||
    entrantIds.length < 1 ||
    entrantIds.length > 100 ||
    ![...entrantIds].every(id) ||
    new Set(entrantIds).size !== entrantIds.length
  ) {
    throw new TypeError("Invalid stable entrant IDs");
  }
  if (
    resetEvery !== null &&
    (!Number.isSafeInteger(resetEvery) || resetEvery < 1 || resetEvery > 1000)
  ) {
    throw new RangeError("Invalid automatic reset interval");
  }
  return Object.freeze({
    entrantIds: stringList(entrantIds),
    catalogVersion,
    resetEvery,
    settledQuestions: 0,
    settledSinceReset: 0,
    resetEpoch: 0,
    lockedSeriesByEntrant: empty(entrantIds),
    active: null,
    retired: Object.freeze({}),
  });
}

export function getCEESeriesBPView(state: CEESeriesBPState): CEESeriesBPView {
  return Object.freeze({
    entrantIds: state.entrantIds,
    catalogVersion: state.catalogVersion,
    resetEvery: state.resetEvery,
    activeQuestionId: state.active?.id ?? null,
    settledQuestions: state.settledQuestions,
    settledSinceReset: state.settledSinceReset,
    resetEpoch: state.resetEpoch,
    lockedSeriesByEntrant: state.lockedSeriesByEntrant,
  });
}

export function openCEESeriesBPQuestion(
  state: CEESeriesBPState,
  { questionId }: { questionId: string }
): CEESeriesBPState {
  requireId(questionId, "question ID");
  if (state.active?.id === questionId) return state;
  if (state.active || Object.hasOwn(state.retired, questionId))
    throw new Error("Only a new question can open between questions");
  return Object.freeze({
    ...state,
    active: Object.freeze({
      id: questionId,
      locked: state.lockedSeriesByEntrant,
      accepted: empty(state.entrantIds),
    }),
  });
}

function requireQuestion(state: CEESeriesBPState, questionId: string): OpenQuestion {
  requireId(questionId, "question ID");
  if (!state.active || state.active.id !== questionId) throw new Error("Question is not open");
  return state.active;
}

function inspect(
  state: CEESeriesBPState,
  { questionId, entrantId, characterId, exact }: CEESeriesBPInput,
  catalog: CEESeriesBPCatalog
): { decision: CEESeriesBPDecision; key?: string; active: OpenQuestion } {
  const active = requireQuestion(state, questionId);
  requireId(entrantId, "entrant ID");
  if (!Object.hasOwn(active.locked, entrantId)) throw new Error("Unknown stable entrant");
  if (!Number.isSafeInteger(characterId) || characterId <= 0 || typeof exact !== "boolean")
    throw new TypeError("Invalid native guess");
  if (catalog.version !== state.catalogVersion) throw new Error("Catalog version mismatch");
  const key = catalog.seriesKeyFor(characterId);
  if (key === undefined) return { decision: { allowed: true, reason: "unknown-series" }, active };
  requireId(key, "series key");
  if (!active.locked[entrantId]!.includes(key))
    return { decision: { allowed: true, reason: "available" }, key, active };
  if (exact) return { decision: { allowed: true, reason: "exact-exception" }, key, active };
  return { decision: { allowed: false, reason: "series-banned" }, key, active };
}

export function checkCEESeriesBPGuess(
  state: CEESeriesBPState,
  input: CEESeriesBPInput,
  catalog: CEESeriesBPCatalog
): CEESeriesBPDecision {
  return inspect(state, input, catalog).decision;
}

/** Call only after native acceptance succeeds. Failed or stale attempts never enter this ledger. */
export function recordCEESeriesBPAccepted(
  state: CEESeriesBPState,
  input: CEESeriesBPInput,
  catalog: CEESeriesBPCatalog
): CEESeriesBPState {
  const { decision, key, active } = inspect(state, input, catalog);
  if (!decision.allowed) throw new Error("A banned guess cannot be recorded as accepted");
  if (!key || active.accepted[input.entrantId]!.includes(key)) return state;
  return Object.freeze({
    ...state,
    active: Object.freeze({
      ...active,
      accepted: Object.freeze({
        ...active.accepted,
        [input.entrantId]: stringList([...active.accepted[input.entrantId]!, key]),
      }),
    }),
  });
}

function retiredAs(state: CEESeriesBPState, questionId: string, kind: QuestionKind): boolean {
  requireId(questionId, "question ID");
  if (!Object.hasOwn(state.retired, questionId)) return false;
  if (state.retired[questionId] === kind) return true;
  throw new Error("Question already closed with a different outcome");
}

export function settleCEESeriesBPQuestion(
  state: CEESeriesBPState,
  { questionId }: { questionId: string }
): CEESeriesBPState {
  if (retiredAs(state, questionId, "settled")) return state;
  const active = requireQuestion(state, questionId);
  const count = state.settledSinceReset + 1;
  const reset = state.resetEvery !== null && count === state.resetEvery;
  const locked = reset
    ? empty(state.entrantIds)
    : Object.freeze(
        Object.fromEntries(
          state.entrantIds.map((entrantId) => [
            entrantId,
            stringList(new Set([...active.locked[entrantId]!, ...active.accepted[entrantId]!])),
          ])
        )
      );
  return Object.freeze({
    ...state,
    active: null,
    retired: Object.freeze({ ...state.retired, [questionId]: "settled" }),
    settledQuestions: state.settledQuestions + 1,
    settledSinceReset: reset ? 0 : count,
    resetEpoch: state.resetEpoch + Number(reset),
    lockedSeriesByEntrant: locked,
  });
}

export function cancelCEESeriesBPQuestion(
  state: CEESeriesBPState,
  { questionId }: { questionId: string }
): CEESeriesBPState {
  if (retiredAs(state, questionId, "canceled")) return state;
  requireQuestion(state, questionId);
  return Object.freeze({
    ...state,
    active: null,
    retired: Object.freeze({ ...state.retired, [questionId]: "canceled" }),
  });
}

export function resetCEESeriesBP(state: CEESeriesBPState): CEESeriesBPState {
  if (state.active) throw new Error("Reset is only available between questions");
  return Object.freeze({
    ...state,
    settledSinceReset: 0,
    resetEpoch: state.resetEpoch + 1,
    lockedSeriesByEntrant: empty(state.entrantIds),
  });
}
