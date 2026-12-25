import { useEffect, useState } from "react";
import type { CEETournamentCoin } from "@bakagame/shared";
import { CEE_TOURNAMENT_COINS as COINS } from "@bakagame/shared/values";
import { localStore } from "@/lib/SafeStorage";
import { isBetterCoin } from "@/lib/tournament/Pickem";

const PREFIX = "cee_tournament_coin:";

/**
 * 该画哪一枚硬币：不在这一页时升的级，回来先给他看上次那一枚，下一刻再换成新的，
 * 翻面的过程就不会错过。
 */
export function useSeenCoin(
  tournamentId: string,
  coin: CEETournamentCoin | null
): CEETournamentCoin | null {
  const key = PREFIX + tournamentId;
  const [before] = useState(() => {
    const kept = localStore.get(key);
    const seen = COINS.find((entry) => entry === kept);
    return seen && coin && isBetterCoin(coin, seen) ? seen : null;
  });
  const [caughtUp, setCaughtUp] = useState(before === null);
  useEffect(() => {
    if (caughtUp) return;
    const frame = requestAnimationFrame(() => setCaughtUp(true));
    return () => cancelAnimationFrame(frame);
  }, [caughtUp]);
  useEffect(() => {
    if (coin) localStore.set(key, coin);
  }, [key, coin]);
  return caughtUp ? coin : before;
}
