import { useId } from "react";
import { Eye, EyeOff, MonitorPlay, ScanEye, TriangleAlert } from "lucide-react";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Switch } from "@/components/ui/Switch";
import { useCEETournamentAction } from "@/hooks/UseCEETournamentAction";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import {
  DIRECTOR_GUESS_VIEW_OPTIONS,
  type DirectorGuessView,
} from "@/lib/tournament/CompactGuesses";
import { tournamentScreenPath } from "@/lib/tournament/Labels";
import { CEETournamentTips, type CEETournamentTip } from "../CEETournamentTips";

/** X 光关着时先写观众此刻看不看得到答案，再写打开会怎样。 */
function closedTips({ question, rules, entrants }: CEETournamentMatchView): CEETournamentTip[] {
  const known = question && question.phase !== "guessing" && rules.flow.reveal === "settled";
  const guesses = `答案和${entrants.length > 2 ? "各方" : "双方"}作答`;
  return [
    known
      ? { icon: Eye, lead: "现在", text: "这一题的答案已经公开" }
      : { icon: EyeOff, lead: "现在", text: "观众看不到答案" },
    { icon: ScanEye, lead: "打开后", text: `${known ? "下一题一开始" : ""}${guesses}都公开` },
    { icon: TriangleAlert, lead: "留意", text: "选手另开没登录的页面也看得到" },
  ];
}

/** 导播的两样东西：给观众开关 X 光，与切换视角/投出去的那一整屏画面。 */
export function CEETournamentDirectorDesk({
  match,
  guessView,
  onGuessViewChange,
}: {
  match: CEETournamentMatchView;
  guessView?: DirectorGuessView;
  onGuessViewChange?: (next: DirectorGuessView) => void;
}) {
  const { run, busy } = useCEETournamentAction();
  const navigate = usePageNavigate();
  const id = useId();
  const { xray, actions, tournamentId } = match;
  const screenPath =
    guessView && guessView !== "classic"
      ? `${tournamentScreenPath(tournamentId, match.id)}?view=${guessView}`
      : tournamentScreenPath(tournamentId, match.id);
  return (
    <section
      aria-label="导播操作"
      className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-3"
    >
      <div className="flex min-w-0 flex-1 basis-56 items-start gap-3">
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
          <div id={`${id}-note`} className="text-sm text-muted-foreground">
            {xray ? "换题不会自己关。" : <CEETournamentTips inline tips={closedTips(match)} />}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
        {guessView && onGuessViewChange ? (
          <SegmentedControl
            aria-label="猜测视角"
            value={guessView}
            options={DIRECTOR_GUESS_VIEW_OPTIONS}
            onValueChange={onGuessViewChange}
          />
        ) : null}
        <Button
          variant="outline"
          className="max-sm:w-full"
          onClick={() => void navigate(screenPath)}
        >
          <MonitorPlay aria-hidden="true" />
          打开直播画面
        </Button>
      </div>
    </section>
  );
}
