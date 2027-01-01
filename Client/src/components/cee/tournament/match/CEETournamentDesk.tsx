import { ScanEye } from "lucide-react";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { CollapsibleRegion } from "@/components/ui/Collapsible";
import type { DirectorGuessView } from "@/lib/tournament/CompactGuesses";
import { CEETournamentRefereeAnswer } from "./CEETournamentAnswer";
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
export function CEETournamentDesk({
  match,
  directorOnly = false,
  guessView,
  onGuessViewChange,
}: {
  match: CEETournamentMatchView;
  /** 训练房双身份切到「仅当导播」时隐藏裁判操作与合议卡片，避免误操作。 */
  directorOnly?: boolean;
  guessView?: DirectorGuessView;
  onGuessViewChange?: (next: DirectorGuessView) => void;
}) {
  const { duties, result, crew } = match;
  // 能换人或安排替补的管理员没在执裁，也要有裁判台；出了赛果或仅当导播时不再显示裁判台。
  const judging =
    !directorOnly &&
    !result &&
    (duties.includes("referee") || crew !== null || Boolean(match.actions.substitute));
  const directing = directorOnly || duties.includes("director") || crew !== null;
  return (
    <div className="cee-desk space-y-3">
      <CollapsibleRegion open={!directorOnly}>
        <CEETournamentMotionCard match={match} />
      </CollapsibleRegion>
      {judging || directing ? (
        <div className="overflow-hidden rounded-md border bg-panel">
          <XrayState on={match.xray && !result} />
          {judging ? <CEETournamentRefereeAnswer match={match} /> : null}
          <CollapsibleRegion open={judging}>
            <CEETournamentRefereeDesk match={match} />
          </CollapsibleRegion>
          {directing ? (
            <div className={judging ? "border-t" : undefined}>
              <CEETournamentDirectorDesk
                match={match}
                guessView={guessView}
                onGuessViewChange={onGuessViewChange}
              />
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
