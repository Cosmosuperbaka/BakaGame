import { ScanEye } from "lucide-react";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { CollapsibleRegion } from "@/components/ui/Collapsible";
import { CEETournamentDirectorDesk } from "./CEETournamentDirectorDesk";
import { CEETournamentMotionCard } from "./CEETournamentMotionCard";
import { CEETournamentRefereeDesk } from "./CEETournamentRefereeDesk";

/** X 光一直开着，直到导播关掉：裁判开题之前、导播忙别的时候，都要一眼看得见它还开着。 */
function XrayState({ on }: { on: boolean }) {
  return (
    <CollapsibleRegion open={on}>
      <p
        role="status"
        className="flex items-center gap-2 bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
      >
        <ScanEye aria-hidden="true" className="size-4 shrink-0" />X 光开着，观众正看着答案
      </p>
    </CollapsibleRegion>
  );
}

/** 主持与转播的人在这一场能做的事；一个人可以兼着好几样。只来看比赛的人没有。 */
export function CEETournamentDesk({ match }: { match: CEETournamentMatchView }) {
  const { duties, result, crew } = match;
  // 能换人的管理员没在执裁，也要有裁判台；出了赛果就没什么可裁的了。
  const judging = !result && (duties.includes("referee") || crew !== null);
  const directing = duties.includes("director") || crew !== null;
  return (
    <div className="cee-desk space-y-3">
      <CEETournamentMotionCard match={match} />
      {judging || directing ? (
        <div className="overflow-hidden rounded-md border bg-panel">
          <XrayState on={match.xray && !result} />
          <div className="divide-y">
            {judging ? <CEETournamentRefereeDesk match={match} /> : null}
            {directing ? <CEETournamentDirectorDesk match={match} /> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
