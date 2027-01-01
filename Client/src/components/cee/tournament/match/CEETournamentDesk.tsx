import { EyeOff, ScanEye } from "lucide-react";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { CollapsibleRegion } from "@/components/ui/Collapsible";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import {
  useCEETournamentAction,
  useCEETournamentWriteProblem,
} from "@/hooks/UseCEETournamentAction";
import { cn } from "@/lib/Utils";
import type { DirectorGuessView } from "@/lib/tournament/CompactGuesses";
import { CEETournamentRefereeAnswer } from "./CEETournamentAnswer";
import { CEETournamentDirectorDesk } from "./CEETournamentDirectorDesk";
import { CEETournamentMotionCard } from "./CEETournamentMotionCard";
import { CEETournamentRefereeDesk } from "./CEETournamentRefereeDesk";

/** 两种状态共用一个位置，切换时不会短暂保留上一条提示。 */
function XrayState({ on }: { on: boolean }) {
  const Icon = on ? ScanEye : EyeOff;
  return (
    <p
      role="status"
      className={cn(
        "flex items-center gap-2 px-4 py-2 text-sm font-semibold",
        on ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
      )}
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      {on ? "X 光开启，仅本场裁判和导播可提前看答案" : "X 光关闭"}
    </p>
  );
}

type StaffRole = NonNullable<CEETournamentMatchView["staffRole"]>;

const roleNotes = {
  standby: "本页正在监看。选裁判参与合议，选导播只负责转播。",
  referee: "本页已参与合议。切到导播后，本页退出执裁。",
  director: "本页只负责转播，不参与合议。",
} satisfies Record<StaffRole, string>;

/** 选择只作用于当前页面。等服务端确认后再展示相应操作，不在本地预先切换权限。 */
function MatchRole({ matchId, role }: { matchId: string; role: StaffRole }) {
  const { run, busy } = useCEETournamentAction();
  const problem = useCEETournamentWriteProblem();
  const disabled = busy || problem !== null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1 basis-56">
        <p className="font-semibold">选择本页身份</p>
        <p className="text-sm text-muted-foreground">{problem ?? roleNotes[role]}</p>
      </div>
      <SegmentedControl<StaffRole>
        aria-label="本页身份"
        value={role}
        options={[
          { value: "referee", label: "裁判", disabled },
          { value: "director", label: "导播", disabled },
        ]}
        className="max-sm:w-full"
        onValueChange={(next) => {
          if (next !== "standby" && next !== role)
            void run("cee.tournament.matchRole", { matchId, role: next });
        }}
      />
    </div>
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
  const role = !match.practice && !result && match.seatId === null ? match.staffRole : undefined;
  const canJudge = !directorOnly && (role === undefined || role === "referee");
  // 能换人或安排替补的管理员没在执裁，也要有裁判台；出了赛果或仅当导播时不再显示裁判台。
  const judging =
    canJudge &&
    !result &&
    (duties.includes("referee") || crew !== null || Boolean(match.actions.substitute));
  const directing =
    role !== "standby" && (directorOnly || duties.includes("director") || crew !== null);
  return (
    <div className="cee-desk space-y-3">
      {role ? (
        <div className="rounded-md border bg-panel">
          <MatchRole matchId={match.id} role={role} />
        </div>
      ) : null}
      {canJudge ? <CEETournamentMotionCard match={match} /> : null}
      {judging || directing || role ? (
        <div className="overflow-hidden rounded-md border bg-panel">
          {!result ? <XrayState on={match.xray} /> : null}
          {judging ? <CEETournamentRefereeAnswer match={match} /> : null}
          {canJudge ? (
            <CollapsibleRegion open={judging}>
              <CEETournamentRefereeDesk match={match} />
            </CollapsibleRegion>
          ) : null}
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
