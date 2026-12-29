import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Lock, Trophy } from "lucide-react";
import type { CEETournamentCombinationPool, CEETournamentWalletView } from "@bakagame/shared";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { CollapsibleRegion } from "@/components/ui/Collapsible";
import { optionTappable } from "@/lib/motion/Feedback";
import { dropIn, iconToggle, readoutSwap } from "@/lib/motion/NamedMoves";
import { spring } from "@/lib/motion/Transitions";
import {
  betStanding,
  combinationStanding,
  multipleOptionStats,
  oddsText,
  optionOdds,
  type Bet,
  type MultipleOptionStat,
  type OptionOdds,
} from "@/lib/tournament/Betting";
import {
  isBooleanChoice,
  isFinalChampion,
  isMultipleChoice,
  predictionChoiceText,
  predictionDetail,
  predictionOption,
  predictionTitle,
  type BetPrediction,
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

/** 多选题的一个候选项：不画单项倍率，只画勾选态与多少人选进过组合。 */
function MultipleOption({
  name,
  stat: { backers, share },
  held,
  selected,
  disabled,
  onToggle,
}: {
  name: string;
  stat: MultipleOptionStat;
  held: boolean;
  selected: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const active = held || selected;
  const flat = disabled && !held;
  return (
    <motion.button
      type="button"
      {...(disabled ? {} : optionTappable)}
      aria-pressed={active}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        "cee-bet rounded-md border text-left",
        !disabled && "cursor-pointer",
        active
          ? "border-primary/50 bg-primary/5"
          : flat
            ? "border-transparent text-muted-foreground"
            : "bg-background shadow-sm hover:border-primary/40"
      )}
    >
      <span className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-2 gap-y-1 text-xs text-muted-foreground tabular-nums">
        <span
          className={cn(
            "cee-bet-name cee-names line-clamp-2 min-w-0 font-serif",
            !flat && "font-semibold text-foreground"
          )}
        >
          {name}
        </span>
        <span className="flex size-4 items-center justify-center self-center">
          <AnimatePresence initial={false} mode="wait">
            {active ? (
              <motion.span
                key="checked"
                variants={iconToggle}
                initial="initial"
                animate="animate"
                exit="exit"
                className="inline-flex text-primary"
              >
                <Check aria-hidden="true" className="size-4" />
              </motion.span>
            ) : null}
          </AnimatePresence>
        </span>
        <span className="col-span-2">{backers ? `${backers} 人选` : "没人选"}</span>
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

function CombinationSummary({
  label,
  comboName,
  odds,
  staked,
  action,
}: {
  label: string;
  comboName: string;
  odds: string;
  staked: string;
  action?: React.ReactNode;
}) {
  return (
    <motion.div
      variants={dropIn}
      initial="initial"
      animate="animate"
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-xs tabular-nums"
    >
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="block font-semibold text-foreground">
          {label}：{comboName}
        </span>
        <span className="flex flex-wrap items-center gap-x-2 text-muted-foreground">
          <span className="inline-flex items-baseline gap-0.5">
            当前约
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={odds}
                variants={readoutSwap}
                initial="initial"
                animate="animate"
                exit="exit"
                className="font-semibold text-foreground"
              >
                {odds}
              </motion.span>
            </AnimatePresence>
            倍
          </span>
          <span>{staked}</span>
        </span>
      </span>
      {action}
    </motion.div>
  );
}

function MultipleComboPanel({
  status,
  bet,
  heldIds,
  activeDraft,
  combinations,
  wallet,
  activeName,
  topUpOpen,
  onToggleTopUp,
  onClear,
}: {
  status: BetPrediction["status"];
  bet: Bet | null;
  heldIds: string[] | null;
  activeDraft: string[];
  combinations: CEETournamentCombinationPool;
  wallet: CEETournamentWalletView | null;
  activeName: string;
  topUpOpen: boolean;
  onToggleTopUp: () => void;
  onClear: () => void;
}) {
  if (heldIds && bet) {
    const heldStanding = combinationStanding(combinations, heldIds);
    const note =
      status === "open" ? "只能给原组合加注，不能改选" : `同组合共押 ${heldStanding.staked}`;
    return (
      <CombinationSummary
        label={`已押组合 · 押了 ${bet.stake}`}
        comboName={activeName}
        odds={oddsText(heldStanding.odds)}
        staked={note}
        action={
          status === "open" ? (
            <Button
              type="button"
              size="xs"
              variant={topUpOpen ? "secondary" : "outline"}
              onClick={onToggleTopUp}
            >
              {topUpOpen ? "收起" : "追加原组合"}
            </Button>
          ) : null
        }
      />
    );
  }
  if (!wallet || activeDraft.length === 0) return null;
  const draftStanding = combinationStanding(combinations, activeDraft);
  return (
    <CombinationSummary
      label={`已选组合（${activeDraft.length} 项）`}
      comboName={activeName}
      odds={oddsText(draftStanding.odds)}
      staked={draftStanding.staked ? `同组合已押 ${draftStanding.staked}` : "还没有人押这组"}
      action={
        <Button type="button" size="xs" variant="ghost" onClick={onClear}>
          清空
        </Button>
      }
    />
  );
}

function MultipleMarketBody({
  prediction,
  combinations,
  wallet,
  bet,
  allowed,
  title,
  context,
}: {
  prediction: BetPrediction;
  combinations: CEETournamentCombinationPool;
  wallet: CEETournamentWalletView | null;
  bet: Bet | null;
  allowed: ReadonlySet<string>;
  title: string;
  context: PredictionContext;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [topUpOpen, setTopUpOpen] = useState(false);
  const { spec, status } = prediction;
  const heldIds = bet && Array.isArray(bet.option) ? bet.option : null;
  const orderIds = (ids: readonly string[]) =>
    prediction.options.map(({ id }) => id).filter((id) => ids.includes(id));
  const toggleOption = (id: string) => {
    if (!wallet) return useCEEStore.getState().promptLogin();
    if (heldIds) {
      setTopUpOpen((open) => !open);
      return;
    }
    setSelectedIds((current) =>
      orderIds(current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
    );
  };

  const activeDraft = !heldIds && status === "open" ? orderIds(selectedIds) : [];
  const activeChoice = heldIds ?? activeDraft;
  const activeName = activeChoice.length ? predictionChoiceText(spec, activeChoice, context) : "";
  const stakeOpen =
    wallet !== null && status === "open" && (heldIds ? topUpOpen : activeDraft.length > 0);
  const finishStake = () => (heldIds ? setTopUpOpen(false) : setSelectedIds([]));

  return (
    <div className="space-y-2.5">
      <div
        role="group"
        aria-label={title}
        className="cee-bets"
        data-count={prediction.options.length}
      >
        {multipleOptionStats(prediction).map((stat) => (
          <MultipleOption
            key={stat.id}
            name={predictionOption(spec, stat.id, context)}
            stat={stat}
            held={heldIds ? heldIds.includes(stat.id) : false}
            selected={!heldIds && activeDraft.includes(stat.id)}
            disabled={!allowed.has(stat.id)}
            onToggle={() => toggleOption(stat.id)}
          />
        ))}
      </div>
      <MultipleComboPanel
        status={status}
        bet={bet}
        heldIds={heldIds}
        activeDraft={activeDraft}
        combinations={combinations}
        wallet={wallet}
        activeName={activeName}
        topUpOpen={topUpOpen}
        onToggleTopUp={() => setTopUpOpen((open) => !open)}
        onClear={() => setSelectedIds([])}
      />
      <CollapsibleRegion open={stakeOpen}>
        {stakeOpen ? (
          <CEETournamentStake
            key={prediction.id}
            prediction={prediction}
            option={activeChoice}
            name={activeName}
            wallet={wallet}
            held={heldIds ? bet!.stake : 0}
            onDone={finishStake}
          />
        ) : null}
      </CollapsibleRegion>
    </div>
  );
}

function MarketHeaderMeta({
  prediction,
  context,
  title,
  multiple,
  boolean,
  champion,
  hasTeams,
  heldChampionName,
  reason,
  closing,
  late,
}: {
  prediction: BetPrediction;
  context: PredictionContext;
  title: string;
  multiple: boolean;
  boolean: boolean;
  champion: boolean;
  hasTeams: boolean;
  heldChampionName: string | null;
  reason: string | null;
  closing: boolean;
  late: boolean;
}) {
  const { spec, combinations } = prediction;
  return (
    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
      <h4 className="text-sm font-semibold text-foreground">{title}</h4>
      {multiple ? <Badge variant="secondary">多选</Badge> : null}
      {boolean ? <Badge variant="secondary">判断</Badge> : null}
      {champion ? <span>{hasTeams ? "选出哪支队会是最终冠军" : "选出最终冠军"}</span> : null}
      {heldChampionName ? (
        <motion.span
          variants={dropIn}
          initial="initial"
          animate="animate"
          className="inline-flex items-center gap-1 font-semibold text-primary"
        >
          <Trophy aria-hidden="true" className="size-3" />
          已押「{heldChampionName}」夺冠
        </motion.span>
      ) : null}
      {multiple && combinations ? (
        <span className="tabular-nums">
          整组下注 · 全对且不多选才算中 · 彩池 {combinations.total}
        </span>
      ) : null}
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
  );
}

/** 一项预测：问什么、各选项的行情，点一项就地填押多少；多选一次押一组。 */
export function CEETournamentMarket({
  prediction,
  wallet,
  closing,
  late,
}: {
  prediction: BetPrediction;
  wallet: CEETournamentWalletView | null;
  /** 同一组里截止时刻不一样时，各写各的。 */
  closing: boolean;
  /** 看着它截止的。 */
  late: boolean;
}) {
  const { view, entrants } = useCEETournamentScope();
  const context: PredictionContext = { view, entrants };
  const [chosen, setChosen] = useState<string | null>(null);
  const { spec, status, combinations } = prediction;
  const { bet, allowed, reason } = betStanding(prediction, wallet);
  const title = predictionTitle(spec, context);
  const multiple = isMultipleChoice(spec) && !!combinations;
  const boolean = isBooleanChoice(spec);
  const champion = isFinalChampion(spec, view.stages);
  const picked = !multiple && chosen !== null && allowed.has(chosen) ? chosen : null;
  const choose = (option: string) => {
    if (!wallet) return useCEEStore.getState().promptLogin();
    setChosen(option === picked ? null : option);
  };
  const heldChampionName =
    champion && bet && typeof bet.option === "string"
      ? predictionOption(spec, bet.option, context)
      : null;

  return (
    <div className="space-y-2">
      <MarketHeaderMeta
        prediction={prediction}
        context={context}
        title={title}
        multiple={multiple}
        boolean={boolean}
        champion={champion}
        hasTeams={view.teams.length > 0}
        heldChampionName={heldChampionName}
        reason={reason}
        closing={closing}
        late={late}
      />
      {status === "waiting" ? (
        <p className="text-sm text-muted-foreground">等人选定下来就能押。</p>
      ) : multiple ? (
        <MultipleMarketBody
          prediction={prediction}
          combinations={combinations}
          wallet={wallet}
          bet={bet}
          allowed={allowed}
          title={title}
          context={context}
        />
      ) : (
        <>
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
                bet={bet && bet.option === odds.id ? bet : null}
                chosen={picked === odds.id}
                disabled={!allowed.has(odds.id)}
                onChoose={() => choose(odds.id)}
              />
            ))}
          </div>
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
        </>
      )}
    </div>
  );
}
