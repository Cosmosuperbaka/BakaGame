import { type CEEMatchLifecycle, getCEEMatchLifecycleView } from "../domain/CEEMatchLifecycle";
import type { CEEPrivateMatchScheduleView } from "./CEEPrivateMatchRoom";

type LifecycleResult = CEEMatchLifecycle | null | undefined;

/** Supplies the admission facade's internal schedule; call only after checking the roster. */
export function createCEEPrivateMatchScheduleReader(
  readLifecycle: (matchId: string) => LifecycleResult | Promise<LifecycleResult>,
  now: () => number = Date.now
) {
  return async (matchId: string): Promise<CEEPrivateMatchScheduleView | null> => {
    const lifecycle = await readLifecycle(matchId);
    if (!lifecycle || lifecycle.matchId !== matchId) return null;
    const { roomId, phase } = getCEEMatchLifecycleView(lifecycle, now());
    return Object.freeze({ matchId, roomId, phase });
  };
}
