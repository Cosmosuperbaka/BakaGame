export type CEEDuelHit = "miss" | "series" | "exact";
type Pair<T> = readonly [T, T];
type Side = 0 | 1;
type Overtime = { readonly mode: "race"; readonly target: number } | { readonly mode: "cs" };

export interface CEEDuelRules {
  readonly bestOf?: 1 | 3 | 5;
  readonly resetBPBetweenGames?: boolean;
  readonly seriesPoints: number;
  readonly exactPoints: number;
  readonly matchPoint: number;
  readonly overtime: Overtime;
  readonly resetBPOnOvertime: boolean;
}

export interface CEEDuel {
  readonly rules: CEEDuelRules;
  readonly phase: "regulation" | "overtime" | "finished";
  readonly regulation: Pair<number>;
  readonly overtimeTotal: Pair<number>;
  readonly csBlock: Pair<number>;
  readonly overtimeBlock: number;
  readonly winner: Side | null;
  readonly questionsSettled: number;
}

function pair<T>(a: T, b: T): Pair<T> {
  return Object.freeze([a, b] as const);
}

export function createCEEMatchDuel(options: Partial<CEEDuelRules> = {}): CEEDuel {
  const {
    seriesPoints = 1,
    exactPoints = 3,
    matchPoint = 30,
    overtime = { mode: "race", target: 4 },
    resetBPOnOvertime = true,
  } = options;
  const isInteger = (n: number, min: number) => Number.isSafeInteger(n) && n >= min;
  if (
    (options.bestOf !== undefined && ![1, 3, 5].includes(options.bestOf)) ||
    (options.resetBPBetweenGames !== undefined &&
      typeof options.resetBPBetweenGames !== "boolean") ||
    !isInteger(seriesPoints, 0) ||
    !isInteger(exactPoints, 1) ||
    !isInteger(matchPoint, 1) ||
    typeof resetBPOnOvertime !== "boolean" ||
    (overtime.mode !== "race" && overtime.mode !== "cs") ||
    (overtime.mode === "race" && !isInteger(overtime.target, 1))
  )
    throw new RangeError("Invalid duel rules");
  return Object.freeze({
    rules: Object.freeze({
      ...(options.bestOf === 3 || options.bestOf === 5 ? { bestOf: options.bestOf } : {}),
      ...(options.resetBPBetweenGames === true ? { resetBPBetweenGames: true } : {}),
      seriesPoints,
      exactPoints,
      matchPoint,
      overtime: Object.freeze({ ...overtime }),
      resetBPOnOvertime,
    }),
    phase: "regulation",
    regulation: pair(0, 0),
    overtimeTotal: pair(0, 0),
    csBlock: pair(0, 0),
    overtimeBlock: 0,
    winner: null,
    questionsSettled: 0,
  });
}

function add(a: Pair<number>, b: Pair<number>): Pair<number> {
  const total = pair(a[0] + b[0], a[1] + b[1]);
  if (!total.every(Number.isSafeInteger)) throw new RangeError("Duel score overflow");
  return total;
}

function winningSide(a: boolean, b: boolean): Side | null {
  return a === b ? null : a ? 0 : 1;
}

export function getCEEDuelScore(state: CEEDuel): Pair<number> {
  return state.rules.overtime.mode === "cs"
    ? add(state.regulation, state.overtimeTotal)
    : state.regulation;
}

type DuelDraft = { -readonly [Key in keyof CEEDuel]: CEEDuel[Key] };

function finishDuel(next: DuelDraft, side: Side): void {
  next.phase = "finished";
  next.winner = side;
}

function settleRegulation(next: DuelDraft, [a, b]: Pair<CEEDuelHit>): boolean {
  const { seriesPoints, exactPoints, matchPoint } = next.rules;
  const previous = next.regulation;
  const points = (hit: CEEDuelHit) =>
    hit === "exact" ? exactPoints : hit === "series" ? seriesPoints : 0;
  next.regulation = add(previous, pair(points(a), points(b)));

  if (next.regulation[0] >= matchPoint && next.regulation[1] >= matchPoint) {
    next.phase = "overtime";
    next.overtimeBlock = 1;
    return true;
  }
  const winner = winningSide(
    previous[0] >= matchPoint && a === "exact",
    previous[1] >= matchPoint && b === "exact"
  );
  if (winner !== null) finishDuel(next, winner);
  return false;
}

function settleRace(next: DuelDraft, [a, b]: Pair<CEEDuelHit>, target: number): void {
  next.overtimeTotal = add(next.overtimeTotal, pair(Number(a === "exact"), Number(b === "exact")));
  const [left, right] = next.overtimeTotal;
  const winner = winningSide(left >= target && left > right, right >= target && right > left);
  if (winner !== null) finishDuel(next, winner);
}

function settleCSBlock(next: DuelDraft, [a, b]: Pair<CEEDuelHit>): void {
  const round = winningSide(a === "exact", b === "exact");
  if (round === null) return;

  const point = pair(Number(round === 0), Number(round === 1));
  next.csBlock = add(next.csBlock, point);
  next.overtimeTotal = add(next.overtimeTotal, point);
  if (next.csBlock[round] === 4) finishDuel(next, round);
  else if (next.csBlock[0] === 3 && next.csBlock[1] === 3) {
    next.csBlock = pair(0, 0);
    next.overtimeBlock += 1;
  }
}

/**
 * Accept one best hit per team at synchronized settlement; exact replaces same-series points.
 * A threshold earned on this question cannot itself win. If both qualify, overtime takes precedence.
 * Proposed tie rules: race credits both exacts but continues if both meet target in a tie;
 * CS credits only a sole exact, replays undecided rounds, and at 3–3 opens a new six-round block.
 * Preserve the previous completed-round total across blocks. If enabled, only initial OT entry emits a BP reset.
 * The caller must persist settlement state and consume the reset signal together.
 */
export function settleCEEDuelQuestion(
  state: CEEDuel,
  questionNumber: number,
  hits: Pair<CEEDuelHit>
): { readonly state: CEEDuel; readonly resetBP: boolean } {
  if (!Number.isSafeInteger(questionNumber) || questionNumber !== state.questionsSettled + 1)
    throw new RangeError("Expected the next unsettled duel question");
  if (state.phase === "finished") throw new Error("Duel already finished");
  if (
    !hits.every((hit) => hit === "miss" || hit === "series" || hit === "exact") ||
    hits.length !== 2
  )
    throw new TypeError("Expected one duel hit per side");
  const next: DuelDraft = { ...state, questionsSettled: questionNumber };
  const overtime = state.rules.overtime;
  let resetBP = false;
  if (state.phase === "regulation")
    resetBP = settleRegulation(next, hits) && state.rules.resetBPOnOvertime;
  else if (overtime.mode === "race") settleRace(next, hits, overtime.target);
  else settleCSBlock(next, hits);
  return { state: Object.freeze(next), resetBP };
}

export interface CEEDuelSeriesView {
  readonly bestOf: 1 | 3 | 5;
  readonly game: number;
  readonly wins: Pair<number>;
  readonly phase: "playing" | "between-games" | "finished";
  readonly winner: Side | null;
  readonly revision: number;
}

/** Completed previous games are immutable; the in-progress duel contributes at most one win. */
export function projectCEEDuelSeries(
  duel: CEEDuel,
  previous: Pair<number>,
  revision: number
): CEEDuelSeriesView {
  const bestOf = duel.rules.bestOf ?? 1;
  const wins = add(previous, pair(Number(duel.winner === 0), Number(duel.winner === 1)));
  const target = (bestOf + 1) / 2;
  const winner = wins[0] >= target ? 0 : wins[1] >= target ? 1 : null;
  return {
    bestOf,
    game: previous[0] + previous[1] + 1,
    wins,
    winner,
    phase: winner !== null ? "finished" : duel.winner !== null ? "between-games" : "playing",
    revision,
  };
}
