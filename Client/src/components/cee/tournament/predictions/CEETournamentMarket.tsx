import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Lock } from "lucide-react";
import type { CEETournamentPredictionView, CEETournamentWalletView } from "@bakagame/shared";
import { CollapsibleRegion } from "@/components/ui/Collapsible";
import { optionTappable } from "@/lib/motion/Feedback";
import { dropIn, readoutSwap } from "@/lib/motion/NamedMoves";
import { spring } from "@/lib/motion/Transitions";
import {
  betStanding,
  oddsText,
  optionOdds,
  type Bet,
  type OptionOdds,
} from "@/lib/tournament/Betting";
import {
  predictionDetail,
  predictionOption,
  predictionTitle,
  type PredictionContext,
} from "@/lib/tournament/Predictions";
import { cn } from "@/lib/Utils";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentClosing } from "./CEETournamentClosing";
import { CEETournamentStake } from "./CEETournamentStake";
import "../CEETournament.css";

/**
 * 一个选项：叫什么、几倍、多少人押了它。倍率变了数字换一下，占比条跟着伸缩。
 * 能押的像按钮，有底有边；押了的描主色、打勾；押不了的只剩字和占比，看不出能点。
 * 名字总要写全：格子窄时押了多少换到倍率后面，几人押让出来。
 */
function Option({
  name,
  odds: { odds, share, backers },
  bet,
  chosen,
  disabled,
  onChoose,
}: {
  name: string;
  odds: OptionOdds;
  bet: Bet | null;
  chosen: boolean;
  disabled: boolean;
  onChoose: () => void;
}) {
  const shown = oddsText(odds);
  const flat = disabled && !bet;
  return (
    <motion.button
      type="button"
      {...(disabled ? {} : optionTappable)}
      aria-pressed={chosen}
      disabled={disabled}
      onClick={onChoose}
      className={cn(
        "cee-bet rounded-md border text-left",
        !disabled && "cursor-pointer",
        bet || chosen
          ? "border-primary/50 bg-primary/5"
          : flat
            ? "border-transparent text-muted-foreground"
            : "bg-background shadow-sm hover:border-primary/40"
      )}
    >
      <span
        className="cee-bet-cells grid items-baseline gap-x-1 text-xs text-muted-foreground tabular-nums"
        data-held={bet ? "" : undefined}
      >
        <span
          className={cn(
            "cee-bet-name cee-names line-clamp-2 min-w-0 font-serif",
            !flat && "font-semibold"
          )}
        >
          {name}
        </span>
        {bet ? (
          <motion.span
            variants={dropIn}
            initial="initial"
            animate="animate"
            className="cee-bet-stake flex items-center gap-1 font-semibold text-primary"
          >
            <Check aria-hidden="true" className="cee-bet-check size-3.5" />
            <span>
              押<span className="cee-bet-spare">了</span> {bet.stake}
            </span>
          </motion.span>
        ) : null}
        <span className="flex items-baseline gap-0.5">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={shown}
              variants={readoutSwap}
              initial="initial"
              animate="animate"
              exit="exit"
              className={cn(
                "font-serif text-lg leading-tight sm:text-xl",
                !flat && "font-semibold text-foreground"
              )}
            >
              {shown}
            </motion.span>
          </AnimatePresence>
          倍
        </span>
        <span className="cee-bet-backers">{backers ? `${backers} 人押` : "没人押"}</span>
      </span>
      <motion.span
        aria-hidden="true"
        className="cee-bet-share"
        initial={false}
        animate={{ scaleX: share }}
        transition={spring.settle}
      />
    </motion.button>
  );
}

/** 一项预测：问什么、各选项的行情，点一项就地填押多少。 */
export function CEETournamentMarket({
  prediction,
  wallet,
  closing,
  late,
}: {
  prediction: CEETournamentPredictionView;
  wallet: CEETournamentWalletView | null;
  /** 同一组里截止时刻不一样时，各写各的。 */
  closing: boolean;
  /** 看着它截止的。 */
  late: boolean;
}) {
  const { view, entrants } = useCEETournamentScope();
  const context: PredictionContext = { view, entrants };
  const [chosen, setChosen] = useState<string | null>(null);
  const { spec, status } = prediction;
  const { bet, allowed, reason } = betStanding(prediction, wallet);
  const title = predictionTitle(spec, context);
  const picked = chosen !== null && allowed.has(chosen) ? chosen : null;
  const choose = (option: string) => {
    if (!wallet) return useCEEStore.getState().promptLogin();
    setChosen(option === picked ? null : option);
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        <h4 className="text-sm font-semibold text-foreground">{title}</h4>
        {spec.kind === "score" ? <span>{predictionDetail(spec, context)}</span> : null}
        {reason ? (
          <span className="flex items-center gap-1">
            <Lock aria-hidden="true" className="size-3" />
            {reason}
          </span>
        ) : null}
        {closing ? (
          <div className="ml-auto">
            <CEETournamentClosing brief prediction={prediction} late={late} />
          </div>
        ) : null}
      </div>
      {status === "waiting" ? (
        <p className="text-sm text-muted-foreground">等人选定下来就能押。</p>
      ) : (
        <div
          role="group"
          aria-label={title}
          className="cee-bets"
          data-count={prediction.options.length}
        >
          {optionOdds(prediction).map((odds) => (
            <Option
              key={odds.id}
              name={predictionOption(spec, odds.id, context)}
              odds={odds}
              bet={bet?.option === odds.id ? bet : null}
              chosen={picked === odds.id}
              disabled={!allowed.has(odds.id)}
              onChoose={() => choose(odds.id)}
            />
          ))}
        </div>
      )}
      <CollapsibleRegion open={picked !== null}>
        {picked !== null && wallet ? (
          <CEETournamentStake
            key={picked}
            prediction={prediction}
            option={picked}
            name={predictionOption(spec, picked, context)}
            wallet={wallet}
            held={bet?.stake ?? 0}
            onDone={() => setChosen(null)}
          />
        ) : null}
      </CollapsibleRegion>
    </div>
  );
}
