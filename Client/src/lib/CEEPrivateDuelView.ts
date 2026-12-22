export interface CEEPrivateDuelSeries {
  readonly bestOf: 1 | 3 | 5;
  readonly wins: readonly [number, number];
  readonly game: number;
  readonly phase: "playing" | "between-games" | "finished";
  readonly winner: 0 | 1 | null;
  readonly revision: number;
}

export function decodeDuelSeries(value: unknown): CEEPrivateDuelSeries | undefined {
  const row = toCEERecord(value);
  if (!row) return;
  const { bestOf, game, phase, winner, revision } = row;
  const wins = pair(row.wins);
  if (
    (bestOf !== 1 && bestOf !== 3 && bestOf !== 5) ||
    !wins ||
    !isCEECount(game) ||
    game < 1 ||
    game > bestOf ||
    !isCEECount(revision) ||
    (phase !== "playing" && phase !== "between-games" && phase !== "finished") ||
    (winner !== null && winner !== 0 && winner !== 1) ||
    wins.some((count) => count > Math.ceil(bestOf / 2))
  )
    return;
  return { bestOf, game, wins, phase, winner, revision };
}

export interface CEEPrivateDuelView {
  readonly series?: CEEPrivateDuelSeries;
  readonly teamNames?: readonly [string, string];
  readonly phase: "regulation" | "overtime" | "finished";
  readonly scores: readonly [number, number];
  readonly overtimeTotal: readonly [number, number];
  readonly overtimeMode: "race" | "cs";
  readonly overtimeBlock: number;
  readonly winner: 0 | 1 | null;
  readonly ownSide?: 0 | 1;
  readonly matchPoints?: readonly [boolean, boolean];
}

/** Numeric side and display label are deliberately separate. Older saved matches
 * have no named roster; use their original public side names, never their IDs. */
export function privateDuelTeamNames(duel: Pick<CEEPrivateDuelView, "teamNames">) {
  return duel.teamNames ?? (["A 队", "B 队"] as const);
}

export function isCEECount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function toCEERecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function pair(value: unknown): readonly [number, number] | null {
  if (
    !Array.isArray(value) ||
    value.length !== 2 ||
    !isCEECount(value[0]) ||
    !isCEECount(value[1])
  ) {
    return null;
  }
  return [value[0], value[1]];
}

/** Accept only the authorized socket's scoreboard fields; no guesses or account data. */
export function decodePrivateDuelView(value: unknown): CEEPrivateDuelView | undefined {
  const row = toCEERecord(value);
  if (!row) return undefined;
  const { phase, overtimeMode, overtimeBlock, winner, matchPoints, ownSide } = row;
  const scores = pair(row.scores);
  const overtimeTotal = pair(row.overtimeTotal);
  if (
    !scores ||
    !overtimeTotal ||
    (phase !== "regulation" && phase !== "overtime" && phase !== "finished") ||
    (overtimeMode !== "race" && overtimeMode !== "cs") ||
    !isCEECount(overtimeBlock) ||
    (winner !== 0 && winner !== 1 && winner !== null)
  ) {
    return undefined;
  }
  const badges =
    Array.isArray(matchPoints) &&
    matchPoints.length === 2 &&
    typeof matchPoints[0] === "boolean" &&
    typeof matchPoints[1] === "boolean"
      ? ([matchPoints[0], matchPoints[1]] as const)
      : undefined;
  return {
    ...(Array.isArray(row.teamNames) &&
    row.teamNames.length === 2 &&
    row.teamNames.every((name) => typeof name === "string" && name.trim() && [...name].length <= 32)
      ? { teamNames: [row.teamNames[0], row.teamNames[1]] as const }
      : {}),
    series: decodeDuelSeries(row.series),
    phase,
    scores,
    overtimeTotal,
    overtimeMode,
    overtimeBlock,
    winner,
    matchPoints: badges,
    ownSide: ownSide === 0 || ownSide === 1 ? ownSide : undefined,
  };
}
