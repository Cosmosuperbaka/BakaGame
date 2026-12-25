import { useId } from "react";
import { MonitorPlay, ScanEye } from "lucide-react";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { Switch } from "@/components/ui/Switch";
import { useCEETournamentAction } from "@/hooks/UseCEETournamentAction";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import { tournamentScreenPath } from "@/lib/tournament/Labels";

/** X 光关着时先写观众此刻看不看得到答案，再写打开会怎样。 */
function closedNote({ question, rules, entrants }: CEETournamentMatchView): string {
  const known = question && question.phase !== "guessing" && rules.flow.reveal === "settled";
  const guesses = `${entrants.length > 2 ? "各方" : "双方"}的作答也会公开`;
  const now = known
    ? `这一题的答案已经公开。打开后，下一题一开始观众就看得到答案，${guesses}`
    : `观众现在看不到答案，打开后马上看得到，${guesses}`;
  return `${now}。选手另开一个没登录的页面也看得到。`;
}

/** 导播的两样东西：给观众开关 X 光，与投出去的那一整屏画面。 */
export function CEETournamentDirectorDesk({ match }: { match: CEETournamentMatchView }) {
  const { run, busy } = useCEETournamentAction();
  const navigate = usePageNavigate();
  const id = useId();
  const { xray, actions, tournamentId } = match;
  return (
    <section
      aria-label="导播操作"
      className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-3"
    >
      <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
        <Switch
          id={`${id}-xray`}
          aria-describedby={`${id}-note`}
          checked={xray}
          disabled={!actions.xray || busy}
          onCheckedChange={(on) => void run("cee.tournament.xray", { on })}
        />
        <div className="min-w-0">
          <label
            htmlFor={`${id}-xray`}
            className="flex cursor-pointer items-center gap-1.5 text-base font-semibold"
          >
            <ScanEye aria-hidden="true" className="size-4" />X 光
          </label>
          <p id={`${id}-note`} className="text-sm text-muted-foreground">
            {xray ? "换题不会自己关。" : closedNote(match)}
          </p>
        </div>
      </div>
      <Button
        variant="outline"
        className="max-sm:w-full"
        onClick={() => void navigate(tournamentScreenPath(tournamentId, match.id))}
      >
        <MonitorPlay aria-hidden="true" />
        打开直播画面
      </Button>
    </section>
  );
}
