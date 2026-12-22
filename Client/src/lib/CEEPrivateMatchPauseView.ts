import { isCEECount, toCEERecord } from "./CEEPrivateDuelView";

export interface CEEPrivateMatchPauseView {
  readonly state: "paused" | "resuming";
  readonly missingCount: number;
  readonly missingLabels?: readonly string[];
  readonly resumeAt?: number;
  readonly serverNow: number;
  readonly remainingMs?: number | null;
  readonly canResume: boolean;
}

function publicLabel(value: unknown): value is string {
  return (
    typeof value === "string" && value.length > 0 && value.length <= 120 && value.trim() === value
  );
}

/** Keep only the official sanitized status (never seat, team, or account identifiers). */
export function decodePrivateMatchPause(value: unknown): CEEPrivateMatchPauseView | undefined {
  const row = toCEERecord(value);
  if (!row) return undefined;
  const { state, missingCount, missingLabels, serverNow, resumeAt, remainingMs } = row;
  if (
    (state !== "paused" && state !== "resuming") ||
    !isCEECount(missingCount) ||
    !isCEECount(serverNow)
  ) {
    return undefined;
  }
  if (state === "resuming" && (!isCEECount(resumeAt) || missingCount !== 0)) return undefined;
  return {
    state,
    missingCount,
    serverNow,
    ...(remainingMs === null || isCEECount(remainingMs) ? { remainingMs } : {}),
    ...(state === "resuming" && isCEECount(resumeAt) ? { resumeAt } : {}),
    ...(Array.isArray(missingLabels) &&
    missingLabels.length <= missingCount &&
    missingLabels.every(publicLabel)
      ? { missingLabels: [...missingLabels] }
      : {}),
    canResume: row.canResume === true && state === "paused" && missingCount === 0,
  };
}
