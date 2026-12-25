import { useState } from "react";
import type { CEETournamentPredictionsView } from "@bakagame/shared";
import { Coins, Plus } from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/components/ui/Button";
import { originOfEvent } from "@/hooks/UseOriginTracker";
import type { OriginPoint } from "@/lib/motion/Origin";
import { tournamentManagePath } from "@/lib/tournament/Labels";
import {
  isBetPrediction,
  predictionKey,
  suggestedPredictions,
  type BetPrediction,
} from "@/lib/tournament/Predictions";
import { isStageBegun, pickableStages } from "@/lib/tournament/Pickem";
import { predictionGroup } from "@/lib/tournament/PredictionDraft";
import {
  ceeTournamentDraftKey,
  useCEETournamentDraftStore,
} from "@/stores/UseCEETournamentDraftStore";
import { CEETournamentPanel } from "../CEETournamentPanel";
import { CEETournamentPickemSettings } from "./CEETournamentPickemSettings";
import { CEETournamentPlays } from "./CEETournamentPlays";
import { CEETournamentPredictionAdd } from "./CEETournamentPredictionAdd";
import { CEETournamentPredictionList } from "./CEETournamentPredictionList";
import { CEETournamentPredictionSuggest } from "./CEETournamentPredictionSuggest";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentEmpty } from "../CEETournamentShell";

/** Bakabet：等着公布结果的最急，其次是推荐开的，再管已经开了的。 */
function Bets({ predictions }: { predictions: readonly BetPrediction[] }) {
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
          大家拿积分押，按截止时的倍率派回；积分只在这个赛事里有用。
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

function Panel({ data }: { data: CEETournamentPredictionsView }) {
  const { view } = useCEETournamentScope();
  const unsaved = useCEETournamentDraftStore(
    ({ drafts }) => drafts[ceeTournamentDraftKey(view.id, "pickem")]?.dirty ?? false
  );
  const { coin, predictions } = data;
  const bets = predictions.filter(isBetPrediction);
  const count = (wanted: string) =>
    bets.filter((prediction) => predictionGroup(prediction) === wanted).length;
  const stages = predictions.filter(
    ({ spec, cancelled }) => spec.kind === "pickem" && !cancelled
  ).length;
  const coinNote = stages ? `猜 ${stages} 个阶段` : "要重新放阶段";
  const waiting = count("answer");
  const openable = pickableStages(view).some(({ id }) => !isStageBegun(view, id));
  return (
    <CEETournamentPlays
      label="管哪一种"
      first={waiting || (!coin && !openable) ? "bet" : "coin"}
      pages={{
        coin: {
          note: coin ? coinNote : "还没开",
          unsaved,
          content: <CEETournamentPickemSettings data={data} />,
        },
        bet: {
          note: waiting ? `${waiting} 项等你公布结果` : `正开着 ${count("open")} 项`,
          content: <Bets predictions={bets} />,
        },
      }}
    />
  );
}

/** 预测：赛事通行证整份设置，Bakabet 一项一项开。数据只在开着这一页时才推来。 */
export function CEETournamentPredictionPanel() {
  return (
    <div className="pt-4">
      <CEETournamentPanel panel="predictions">{(data) => <Panel data={data} />}</CEETournamentPanel>
    </div>
  );
}
