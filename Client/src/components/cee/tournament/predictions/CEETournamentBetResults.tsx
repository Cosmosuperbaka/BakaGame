import { Fragment, useState } from "react";
import { Check, Undo2, X } from "lucide-react";
import type { CEETournamentPredictionView, CEETournamentWalletView } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { groupPredictions, sharedNote } from "@/lib/tournament/Betting";
import {
  PREDICTION_STATUS_TEXT,
  predictionOption,
  predictionPlace,
  predictionTitle,
} from "@/lib/tournament/Predictions";
import { useCEETournamentScope } from "../CEETournamentScope";

const SHOWN = 12;

/** 押的那一注怎么样了：中了写赚多少，退回的写明退回。窄屏上排成一行，放在结果下面。 */
function Mine({ choice, stake, payout }: { choice: string; stake: number; payout: number }) {
  const back = payout === stake;
  const won = payout > stake;
  const Icon = back ? Undo2 : won ? Check : X;
  return (
    <span className="flex shrink-0 flex-row-reverse items-baseline justify-between gap-x-4 gap-y-0.5 tabular-nums sm:flex-col sm:items-end">
      <span className="flex items-center gap-1.5 text-base font-semibold">
        <Icon
          aria-hidden="true"
          className={won ? "size-4 text-success" : "size-4 text-muted-foreground"}
        />
        {back ? "退回" : won ? `+${payout - stake}` : `-${stake}`}
      </span>
      <span className="text-xs text-muted-foreground">
        押了「{choice}」{stake}
      </span>
    </span>
  );
}

/** 一项的结果：答案是什么，自己中没中。 */
function Result({
  prediction: { id, spec, status, winners, note, cancelled },
  common,
  wallet,
}: {
  prediction: CEETournamentPredictionView;
  /** 这一组开头已经写过的说明。 */
  common: string | null;
  wallet: CEETournamentWalletView | null;
}) {
  const { view, entrants } = useCEETournamentScope();
  const context = { view, entrants, cancelled };
  const bet = wallet?.bets.find(({ predictionId }) => predictionId === id);
  const answer = winners.map((option) => predictionOption(spec, option, context));
  return (
    <li className="flex flex-col gap-1 border-b py-2.5 sm:flex-row sm:items-center sm:gap-4">
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted-foreground">
          {predictionPlace(spec, context)} · {predictionTitle(spec, context)}
        </p>
        {status === "void" ? (
          <p className="text-base text-muted-foreground">{PREDICTION_STATUS_TEXT.void}</p>
        ) : (
          <p className="flex items-baseline gap-2">
            <span className="shrink-0 text-xs text-muted-foreground">结果</span>
            <span className="font-serif text-base font-semibold">{answer.join("、")}</span>
          </p>
        )}
        {note && note !== common ? <p className="text-xs text-muted-foreground">{note}</p> : null}
      </div>
      {bet && bet.payout !== null ? (
        <Mine
          choice={predictionOption(spec, bet.option, context)}
          stake={bet.stake}
          payout={bet.payout}
        />
      ) : wallet ? (
        <span className="shrink-0 text-sm text-muted-foreground">没参加</span>
      ) : null}
    </li>
  );
}

/** 已经有结果的各项，一行一项；同一场的挨着排，都写着的说明只在开头写一次。 */
export function CEETournamentBetResults({
  predictions,
  wallet,
}: {
  predictions: readonly CEETournamentPredictionView[];
  wallet: CEETournamentWalletView | null;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? predictions : predictions.slice(0, SHOWN);
  return (
    <div className="space-y-3 font-ui">
      <ul className="border-t">
        {groupPredictions(shown).map(({ key, predictions: rows }) => {
          const common = sharedNote(rows);
          return (
            <Fragment key={key}>
              {common ? (
                <li className="bg-muted/40 px-2 py-1.5 text-xs text-muted-foreground">{common}</li>
              ) : null}
              {rows.map((prediction) => (
                <Result
                  key={prediction.id}
                  prediction={prediction}
                  common={common}
                  wallet={wallet}
                />
              ))}
            </Fragment>
          );
        })}
      </ul>
      {predictions.length > shown.length ? (
        <Button variant="outline" className="w-full" onClick={() => setAll(true)}>
          显示全部 {predictions.length} 项
        </Button>
      ) : null}
    </div>
  );
}
