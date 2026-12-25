import { useNavigate } from "react-router";
import type { CEETournamentDrawView, CEETournamentStageView } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { useSecondsLeft } from "@/hooks/UseSecondsLeft";
import { upcomingDraws } from "@/lib/tournament/Draws";
import { drawTitle, tournamentPath } from "@/lib/tournament/Labels";
import { formatMatchTime, formatTournamentWait } from "@/lib/tournament/Time";
import { CEETournamentLiveDot } from "../CEETournamentMatchCard";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentSection } from "../CEETournamentShell";

const DAY_SECONDS = 86_400;

function When({ at }: { at: number }) {
  const left = useSecondsLeft(at);
  if (left <= 0) return "马上开始";
  return left > DAY_SECONDS
    ? formatMatchTime(at)
    : `${formatMatchTime(at)}，还有 ${formatTournamentWait(left * 1000)}`;
}

function DrawCard({ stage, draw }: { stage: CEETournamentStageView; draw: CEETournamentDrawView }) {
  const { view } = useCEETournamentScope();
  const navigate = useNavigate();
  const drawing = draw.status === "drawing";
  const title = drawTitle(draw.round, stage);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-md border bg-card px-4 py-3 font-ui shadow-sm">
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-sm text-muted-foreground tabular-nums">
          {drawing ? (
            <>
              <CEETournamentLiveDot />
              正在抽签，已揭晓 {draw.revealed} / {draw.total}
            </>
          ) : (
            <When at={draw.at!} />
          )}
        </p>
        <p className="truncate font-serif text-lg font-semibold">
          {stage.name === title ? title : `${stage.name} · ${title}`}
        </p>
      </div>
      <Button
        variant={drawing ? "default" : "outline"}
        onClick={() => void navigate(`${tournamentPath(view.id, "bracket")}?stage=${stage.id}`)}
      >
        {drawing ? "看抽签" : "看签池"}
      </Button>
    </li>
  );
}

/** 主页上的抽签预告：约好了什么时候抽，正在抽的可以马上去看。 */
export function CEETournamentDrawCards() {
  const { view } = useCEETournamentScope();
  const draws = upcomingDraws(view.stages);
  if (!draws.length) return null;
  return (
    <CEETournamentSection title="抽签">
      <ul className="space-y-3">
        {draws.map(({ stage, draw }) => (
          <DrawCard key={`${stage.id} ${draw.round}`} stage={stage} draw={draw} />
        ))}
      </ul>
    </CEETournamentSection>
  );
}
