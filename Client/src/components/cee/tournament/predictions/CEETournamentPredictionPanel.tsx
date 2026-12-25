import { useState } from "react";
import type { CEETournamentPredictionsView } from "@bakagame/shared";
import { Coins, Plus } from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/components/ui/Button";
import { originOfEvent } from "@/hooks/UseOriginTracker";
import type { OriginPoint } from "@/lib/motion/Origin";
import { tournamentManagePath } from "@/lib/tournament/Labels";
import { predictionKey, suggestedPredictions } from "@/lib/tournament/Predictions";
import { CEETournamentPanel } from "../CEETournamentPanel";
import { CEETournamentPredictionAdd } from "./CEETournamentPredictionAdd";
import { CEETournamentPredictionList } from "./CEETournamentPredictionList";
import { CEETournamentPredictionSuggest } from "./CEETournamentPredictionSuggest";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentEmpty } from "../CEETournamentShell";

function Panel({ data: { predictions } }: { data: CEETournamentPredictionsView }) {
  const { view, entrants } = useCEETournamentScope();
  const [adding, setAdding] = useState<{ open: boolean; origin: OriginPoint | null }>({
    open: false,
    origin: null,
  });
  const known = new Set(
    predictions.flatMap(({ spec, cancelled }) => (cancelled ? [] : [predictionKey(spec)]))
  );
  const groups = suggestedPredictions({ view, entrants }, known);
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <p className="min-w-0 flex-1 text-sm text-muted-foreground">
          大家在「立即捡钱」里用积分猜，积分只在这个赛事里有用。
        </p>
        <Button
          variant="outline"
          className="shrink-0"
          onClick={(event) => setAdding({ open: true, origin: originOfEvent(event) })}
        >
          <Plus aria-hidden="true" />
          加一项预测
        </Button>
      </div>
      {predictions.length || groups.length ? (
        <CEETournamentPredictionList
          predictions={predictions}
          suggest={<CEETournamentPredictionSuggest groups={groups} />}
        />
      ) : (
        <CEETournamentEmpty
          icon={Coins}
          action={
            <Button asChild variant="outline">
              <Link to={tournamentManagePath(view.id, "matches")}>去排对局</Link>
            </Button>
          }
        >
          还没有开过预测。排好一场对局，这里就会有推荐。
        </CEETournamentEmpty>
      )}
      <CEETournamentPredictionAdd
        {...adding}
        onClose={() => setAdding((current) => ({ ...current, open: false }))}
      />
    </div>
  );
}

/** 预测：等着公布结果的最急，其次是推荐开的，再管已经开了的。数据只在开着这一页时才推来。 */
export function CEETournamentPredictionPanel() {
  return (
    <div className="pt-4">
      <CEETournamentPanel panel="predictions">{(data) => <Panel data={data} />}</CEETournamentPanel>
    </div>
  );
}
