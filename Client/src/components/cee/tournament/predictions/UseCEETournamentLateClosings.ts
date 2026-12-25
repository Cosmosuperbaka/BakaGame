import { useState } from "react";
import type { CEETournamentPredictionView } from "@bakagame/shared";
import { shelfOf } from "@/lib/tournament/Betting";

/** 截止之后还在「可以参加」里留多久，免得正看着的一张卡忽然没了。 */
const STAY_MS = 10 * 60_000;

/** 开着这一页时刚截止、还没结果的几项。 */
export function useCEETournamentLateClosings(
  predictions: readonly CEETournamentPredictionView[],
  now: number
): ReadonlySet<string> {
  const openNow = predictions.filter((entry) => shelfOf(entry) === "open").map(({ id }) => id);
  const [{ open, late }, setSeen] = useState<{
    open: readonly string[];
    /** 每一项是什么时候看到截止的。 */
    late: ReadonlyMap<string, number>;
  }>({ open: openNow, late: new Map() });
  if (openNow.join() !== open.join()) {
    const closed = open.filter((id) => !openNow.includes(id)).map((id) => [id, now] as const);
    setSeen({ open: openNow, late: new Map([...late, ...closed]) });
  }
  return new Set(
    predictions
      .filter(
        (entry) => shelfOf(entry) === "closed" && now - (late.get(entry.id) ?? -Infinity) < STAY_MS
      )
      .map(({ id }) => id)
  );
}
