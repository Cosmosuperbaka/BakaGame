import { useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import type {
  CEETournamentBetChoice,
  CEETournamentPredictionView,
  CEETournamentWalletView,
} from "@bakagame/shared";
import { CEE_TOURNAMENT_PURSE as PURSE } from "@bakagame/shared/values";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { ToggleChip } from "@/components/ui/ToggleChip";
import { useCEETournamentAction } from "@/hooks/UseCEETournamentAction";
import { readoutSwap } from "@/lib/motion/NamedMoves";
import {
  expectedOdds,
  expectedPayout,
  oddsText,
  stakePresets,
  stakeProblem,
} from "@/lib/tournament/Betting";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentScope } from "../CEETournamentScope";
import "../CEETournament.css";

/** 在底下展开时可能落在屏幕外：外层展开到能装下它时，滚到整条都看得见。 */
function useIntoView() {
  const ref = useRef<HTMLFormElement>(null);
  const reduced = useReducedMotion();
  useEffect(() => {
    const form = ref.current;
    const region = form?.parentElement;
    if (!region) return;
    // 展开途中外层还裁着它，这时量出来的位置不对。
    const observer = new ResizeObserver(() => {
      if (region.offsetHeight < form.offsetHeight) return;
      observer.disconnect();
      form.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
    });
    observer.observe(region);
    return () => observer.disconnect();
  }, [reduced]);
  return ref;
}

/** 选好一项后就地填押多少；随时写明押下后的倍率与押中能拿回多少。 */
export function CEETournamentStake({
  prediction,
  option,
  name,
  wallet: { balance },
  held,
  onDone,
}: {
  prediction: CEETournamentPredictionView;
  option: CEETournamentBetChoice;
  name: string;
  wallet: CEETournamentWalletView;
  /** 已经押在这一项（或这一组）上的。 */
  held: number;
  onDone: () => void;
}) {
  const { view } = useCEETournamentScope();
  const { run, isPending } = useCEETournamentAction();
  const id = useId();
  const form = useIntoView();
  const [text, setText] = useState(() => String(Math.min(100, balance)));
  if (balance < PURSE.minStake)
    return <p className="text-sm text-muted-foreground">余额不够再押了，明天来捡点钱。</p>;
  const stake = /^\d+$/.test(text) ? Number(text) : 0;
  const problem = stakeProblem(stake, balance);
  const payout = expectedPayout(prediction, option, held, stake);
  const odds = oddsText(expectedOdds(payout, held + stake));
  const multiple = Array.isArray(option);
  const submit = () =>
    void run(
      "cee.tournament.bet",
      { tournamentId: view.id, predictionId: prediction.id, option, stake },
      {
        key: prediction.id,
        onSuccess: () => {
          useCEEStore
            .getState()
            .showToast(
              held ? `给「${name}」追加了 ${stake}` : `押了 ${stake} 在「${name}」`,
              "success"
            );
          onDone();
        },
      }
    );
  return (
    <form
      ref={form}
      aria-label={`押「${name}」`}
      className="cee-stake scroll-mb-4 font-ui"
      onSubmit={(event) => {
        event.preventDefault();
        if (!problem) submit();
      }}
    >
      <label htmlFor={id} className="text-sm">
        {held ? "再押" : "押"}
      </label>
      <Input
        id={id}
        inputMode="numeric"
        autoComplete="off"
        value={text}
        aria-invalid={problem !== null}
        aria-describedby={`${id}-hint`}
        className="cee-stake-input text-right tabular-nums"
        onChange={(event) => setText(event.target.value.trim())}
      />
      <div role="group" aria-label="快捷金额" className="flex flex-wrap gap-1.5">
        {stakePresets(balance).map((value) => (
          <ToggleChip
            key={value}
            pressed={stake === value}
            onPressedChange={() => setText(String(value))}
          >
            {value}
          </ToggleChip>
        ))}
        <ToggleChip pressed={stake === balance} onPressedChange={() => setText(String(balance))}>
          全部
        </ToggleChip>
      </div>
      <p
        id={`${id}-hint`}
        aria-live="polite"
        className="cee-stake-hint text-sm text-muted-foreground tabular-nums"
      >
        {problem ?? (
          <>
            押下后约{" "}
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={odds}
                variants={readoutSwap}
                initial="initial"
                animate="animate"
                exit="exit"
                className="inline-block font-semibold text-foreground"
              >
                {odds}
              </motion.span>
            </AnimatePresence>{" "}
            倍，{multiple ? "全对且不多选拿回约" : "押中拿回约"}{" "}
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={payout}
                variants={readoutSwap}
                initial="initial"
                animate="animate"
                exit="exit"
                className="inline-block text-base font-semibold text-foreground"
              >
                {payout}
              </motion.span>
            </AnimatePresence>
            {multiple && held ? `（累计押 ${held + stake}）` : null}
          </>
        )}
      </p>
      <Button type="submit" disabled={problem !== null} loading={isPending(prediction.id)}>
        押下
      </Button>
    </form>
  );
}
