import type { CEERoom } from "../domain/CEEModel";

/**
 * Server-side handoff for a known private native nonstop round. A winner or schedule
 * cutoff is not a closure: every contesting unit must have ended, including offline units.
 * The caller supplies trusted room state and the pinned room and question IDs.
 */
export function readCEEPrivateMatchNativeClosure(
  room: CEERoom,
  roomId: string,
  roundId: string
): Readonly<{ roomId: string; roundId: string }> | null {
  const round = room.round;
  if (
    room.id !== roomId ||
    round?.id !== roundId ||
    room.phase !== "settled" ||
    !room.summary ||
    !round.settings.nonstopMode ||
    round.units.size === 0 ||
    [...round.units.values()].some((unit) => !unit.ended)
  )
    return null;
  return Object.freeze({ roomId, roundId });
}
