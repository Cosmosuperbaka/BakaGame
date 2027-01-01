import { useEffect, useRef } from "react";
import { useTabSearchParams } from "@/hooks/UseTabSearchParams";
import { FOCUS_PARAM } from "@/lib/tournament/Labels";

/** 只让目标段落消费一次定位，避免退场中的阶段或相邻段落抢先滚动。 */
export function useCEETournamentStageFocus(section: "seeds" | "rules", stageId?: string) {
  const ref = useRef<HTMLDivElement>(null);
  const [params, setParams] = useTabSearchParams();
  const seeking =
    params.get(FOCUS_PARAM) === section && (!stageId || params.get("stage") === stageId);
  useEffect(() => {
    if (!seeking || !ref.current) return;
    ref.current.scrollIntoView?.({ block: "start" });
    setParams(
      (current) => {
        current.delete(FOCUS_PARAM);
        return current;
      },
      { replace: true }
    );
  }, [seeking, setParams]);
  return ref;
}
