export interface CEEPrivateDuelView {
  readonly phase: "regulation" | "overtime" | "finished";
  readonly scores: readonly [number, number];
  readonly overtimeTotal: readonly [number, number];
  readonly overtimeMode: "race" | "cs";
  readonly overtimeBlock: number;
  readonly winner: 0 | 1 | null;
  readonly ownSide?: 0 | 1;
  readonly matchPoints?: readonly [boolean, boolean];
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
