import { motion } from "framer-motion";
import type { CEETournamentWalletView } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { useSeenCoin } from "@/hooks/UseSeenCoin";
import { duration, ease } from "@/lib/motion/Transitions";
import {
  COIN_TEXT,
  coinHint,
  coinSteps,
  isBetterCoin,
  type CoinStep,
  type PickemPrediction,
} from "@/lib/tournament/Pickem";
import { cn } from "@/lib/Utils";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentCoin, CEETournamentCoinFace } from "./CEETournamentCoin";

/** 我的硬币：手里是哪一枚，每一枚要过几个阶段、升上去发多少。 */
export function CEETournamentCoinCard({
  tiers,
  predictions,
  wallet,
}: {
  tiers: readonly number[];
  predictions: readonly PickemPrediction[];
  wallet: CEETournamentWalletView | null;
}) {
  const { view } = useCEETournamentScope();
  const coin = useSeenCoin(view.id, wallet?.coin ?? null);
  const passed = wallet?.picks.filter((pick) => pick.passed).length ?? 0;
  const steps = coinSteps(tiers, predictions);
  const reached = (step: CoinStep) => coin !== null && !isBetterCoin(step.coin, coin);
  /** 从前一枚走到这一枚的几成。 */
  const progress = (index: number) => {
    const { need } = steps[index]!;
    const from = steps[index - 1]!.need;
    if (reached(steps[index]!)) return 1;
    return coin && need > from ? Math.max(0, Math.min(1, (passed - from) / (need - from))) : 0;
  };
  return (
    <section
      aria-label="我的硬币"
      className="grid gap-x-8 gap-y-6 rounded-md border bg-card px-4 py-5 font-ui sm:px-6 lg:grid-cols-[auto_minmax(0,1fr)] lg:items-center"
    >
      <div className="flex items-center gap-5">
        <CEETournamentCoinFace coin={coin} />
        <div className="min-w-0 space-y-1">
          <p className="font-serif text-3xl leading-tight font-semibold">
            {coin ? COIN_TEXT[coin] : "还没有硬币"}
          </p>
          <p className="text-sm text-muted-foreground tabular-nums">
            {wallet ? coinHint(steps, predictions, wallet) : "登录后挑好一个阶段，就有一枚铜币"}
          </p>
          {wallet ? null : (
            <Button size="sm" className="mt-2" onClick={() => useCEEStore.getState().promptLogin()}>
              登录参加
            </Button>
          )}
        </div>
      </div>
      <ol aria-label="硬币怎么升级" className="cee-coin-steps">
        {steps.map((step, index) => {
          const done = reached(step);
          return (
            <li key={step.coin} className="cee-coin-step" data-reached={done || undefined}>
              {index ? (
                <span aria-hidden="true" className="cee-coin-link">
                  <motion.span
                    initial={false}
                    animate={{ scaleX: progress(index) }}
                    transition={{ duration: duration.slow, ease: ease.out }}
                  />
                </span>
              ) : null}
              <CEETournamentCoin
                coin={step.coin}
                large
                locked={!done}
                decorative
                className="size-10"
              />
              <span
                className={cn(
                  "mt-2 text-sm font-semibold",
                  step.coin === coin ? "text-primary" : !done && "text-muted-foreground"
                )}
              >
                {COIN_TEXT[step.coin]}
                {done ? <span className="sr-only">，已经拿到</span> : null}
              </span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {step.need ? `过 ${step.need} 个阶段` : "参加就有"}
              </span>
              {step.reward ? (
                <span className="text-xs text-muted-foreground tabular-nums">
                  +{step.reward} 积分
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
