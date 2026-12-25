import type { CEETournamentEntrantView } from "@bakagame/shared";
import { useSecondsLeft } from "@/hooks/UseSecondsLeft";

/** 这一次作答还剩几秒；不限时、或看不到的为 null。暂停与断线时停在冻结的那一刻，`running` 为假。 */
export function useCEETournamentTurnClock({
  deadlineAt,
  remainingMs,
}: Pick<CEETournamentEntrantView, "deadlineAt" | "remainingMs">): {
  seconds: number | null;
  running: boolean;
} {
  const ticking = useSecondsLeft(deadlineAt);
  if (deadlineAt !== null) return { seconds: ticking, running: true };
  return { seconds: remainingMs === null ? null : Math.ceil(remainingMs / 1000), running: false };
}
