import { isCEECount, toCEERecord } from "./CEEPrivateDuelView";

export interface CEEPrivateQualifierView {
  readonly phase: "qualifier" | "tiebreak" | "finals" | "finished";
  readonly standings: readonly { label: string; score: number; eligible: boolean }[];
  readonly ownStatus?: "competing" | "waiting" | "eliminated";
  readonly winner?: string;
}

function isLabel(value: unknown): value is string {
  return (
    typeof value === "string" && !!value.trim() && value.length <= 120 && value.trim() === value
  );
}

/** Accept only display-safe official standings from the authenticated tournament socket. */
export function decodePrivateQualifierView(value: unknown): CEEPrivateQualifierView | undefined {
  const object = toCEERecord(value);
  if (!object || !Array.isArray(object.standings)) return undefined;
  const { phase, ownStatus, winner } = object;
  if (phase !== "qualifier" && phase !== "tiebreak" && phase !== "finals" && phase !== "finished")
    return undefined;
  const standings: { label: string; score: number; eligible: boolean }[] = [];
  for (const candidate of object.standings) {
    const row = toCEERecord(candidate);
    if (!row || !isLabel(row.label) || !isCEECount(row.score) || typeof row.eligible !== "boolean")
      return undefined;
    standings.push({ label: row.label, score: row.score, eligible: row.eligible });
  }
  return {
    phase,
    standings,
    ...(ownStatus === "competing" || ownStatus === "waiting" || ownStatus === "eliminated"
      ? { ownStatus }
      : {}),
    ...(phase === "finished" && isLabel(winner) ? { winner } : {}),
  };
}
