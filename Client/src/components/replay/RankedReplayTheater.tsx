import { useMemo } from "react";
import type { RankedReplay } from "@bakagame/shared";
import type { ReplayStart } from "@/hooks/UseReplayPlayer";
import { buildRankedReplay } from "@/lib/replay/RankedReplay";
import { ReplayTheater } from "./ReplayTheater";
import { RankedReplayStage } from "./stages/RankedReplayStage";

/** 一场排位的回放，一局一章。整场内容一次就有，不用按局再取。 */
export function RankedReplayTheater({
  replay,
  start,
  onLeave,
}: {
  replay: RankedReplay;
  start?: ReplayStart;
  onLeave: () => void;
}) {
  const plan = useMemo(() => buildRankedReplay(replay), [replay]);
  return (
    <ReplayTheater chapters={plan.chapters} unit="局" start={start} spoilerLabel="看答案">
      {(view) => <RankedReplayStage view={view} plan={plan} onLeave={onLeave} />}
    </ReplayTheater>
  );
}
