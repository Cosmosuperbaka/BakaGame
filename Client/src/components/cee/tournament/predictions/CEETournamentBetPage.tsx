import { AnimatePresence, motion } from "framer-motion";
import {
  ChartNoAxesColumn,
  Coins,
  Gavel,
  HandCoins,
  History,
  Lock,
  Sword,
  Ticket,
  Timer,
  TrendingUp,
  Undo2,
  UserRoundX,
} from "lucide-react";
import type { CEETournamentPredictionsView, CEETournamentWalletView } from "@bakagame/shared";
import { CEE_TOURNAMENT_PURSE as PURSE } from "@bakagame/shared/values";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useTabSearchParams } from "@/hooks/UseTabSearchParams";
import { fadeSwap } from "@/lib/motion/NamedMoves";
import { betIds, shelfOf } from "@/lib/tournament/Betting";
import { isMultipleChoice, type BetPrediction } from "@/lib/tournament/Predictions";
import { CEETournamentEmpty, CEETournamentSection } from "../CEETournamentShell";
import type { CEETournamentTip } from "../CEETournamentTips";
import { CEETournamentBetResults } from "./CEETournamentBetResults";
import { CEETournamentHowTo } from "./CEETournamentHowTo";
import { CEETournamentMarkets } from "./CEETournamentMarkets";
import { CEETournamentPurseBoard } from "./CEETournamentPurseBoard";
import { CEETournamentWallet } from "./CEETournamentWallet";

const TIPS: readonly CEETournamentTip[] = [
  {
    icon: HandCoins,
    lead: "积分",
    text: `一开始有 ${PURSE.start}，开赛后每天能捡 ${PURSE.daily}。`,
  },
  {
    icon: TrendingUp,
    lead: "倍率",
    text: "押中拿回押的积分 × 截止时的倍率。押的人越少越高，最低 1 倍。",
  },
  {
    icon: Lock,
    lead: "押注与加注",
    text: "单选与判断押一项，多选一次押一组（全对且不多选才算中）；都不能改选，只能给原选择加注。",
  },
  { icon: Timer, lead: "截止", text: "第一场会影响结果的对局开出第一题时。" },
  {
    icon: Undo2,
    lead: "退回",
    text: "正好等于界线、对局取消、没打完就裁定，或主办方作废。",
  },
  {
    icon: Gavel,
    lead: "改判",
    text: "猜谁赢、猜名次按新赛果重算，比分和数据照打出来的。",
  },
  {
    icon: History,
    lead: "选手数据",
    text: "照结算那时的数据定。之后数据榜换了算法，已有的结果也不改。",
  },
  {
    icon: ChartNoAxesColumn,
    lead: "平均数",
    text: "猜谁的 Rating 这类最高时，打的题不到最多那人四分之一的不算。",
  },
  {
    icon: UserRoundX,
    lead: "参赛选手",
    text: "猜胜负和阶段头名只能押本方。比分、名次、题数和选手数据都能押。",
  },
  {
    icon: Sword,
    lead: "斩杀线",
    text: "天天捡、一注不押会有的积分。比它少只是个记号，照样能押。",
  },
  { icon: Ticket, lead: "用处", text: "只在这个赛事里有用，不能充值或提现。" },
];

/** 看哪些：能参加的、自己参加的、截止了的。 */
type Shown = "open" | "mine" | "done";
const GUIDE_TEXT: Record<Shown, string> = {
  open: "点一个选项押积分，押中按截止时的倍率拿回。",
  mine: "押过的还能加注，不能改押别的。",
  done: "打完自动结算；主办方出的题，等主办方公布。",
};

function openGuideText(predictions: readonly BetPrediction[]): string {
  const open = predictions.filter(({ status }) => status === "open");
  const hasMultiple = open.some(({ spec }) => isMultipleChoice(spec));
  if (!hasMultiple) return GUIDE_TEXT.open;
  const hasSingleOrBoolean = open.some(({ spec }) => !isMultipleChoice(spec));
  return hasSingleOrBoolean
    ? "单选与判断点一项押积分，多选先勾选整组再下注，押中按截止时的倍率拿回。"
    : "先勾选要押的组合再下注，全对且不多选按截止时的倍率拿回。";
}
const EMPTY_TEXT: Record<Shown, string> = {
  open: "现在没有能参加的，等主办方开新的。",
  mine: "你还没参加过，挑一项试试。",
  done: "还没有截止的。",
};

/** 按对局归组；有了结果的收成一行一项。 */
function Shelf({
  predictions,
  late,
  wallet,
  empty,
}: {
  predictions: readonly BetPrediction[];
  late: ReadonlySet<string>;
  wallet: CEETournamentWalletView | null;
  empty: string;
}) {
  if (!predictions.length) return <CEETournamentEmpty icon={Coins}>{empty}</CEETournamentEmpty>;
  const settled = predictions.filter((prediction) => shelfOf(prediction) === "settled");
  const active = predictions.filter((prediction) => shelfOf(prediction) !== "settled");
  return (
    <div className="space-y-6">
      {active.length ? (
        <CEETournamentMarkets predictions={active} late={late} wallet={wallet} />
      ) : null}
      {settled.length ? (
        <CEETournamentSection title="已有结果" hint={`${settled.length} 项`}>
          <CEETournamentBetResults predictions={settled} wallet={wallet} />
        </CEETournamentSection>
      ) : null}
    </div>
  );
}

/** Bakabet：上面是钱包，左边挑一项押，右边是财富榜。 */
export function CEETournamentBetPage({
  data: { board, gamblers, killLine },
  predictions,
  late,
  wallet,
}: {
  data: Pick<CEETournamentPredictionsView, "board" | "gamblers" | "killLine">;
  predictions: readonly BetPrediction[];
  /** 看着它们截止的几项。 */
  late: ReadonlySet<string>;
  wallet: CEETournamentWalletView | null;
}) {
  const [params, setParams] = useTabSearchParams();
  const joined = betIds(wallet);
  // 和页签上的数字同一个口径：等人选定下来的还押不了，不算。
  const joinable = predictions.filter(({ status }) => status === "open").length;
  const shelves: Record<Shown, BetPrediction[]> = {
    open: predictions.filter(
      (prediction) => shelfOf(prediction) === "open" || late.has(prediction.id)
    ),
    mine: predictions.filter(({ id }) => joined.has(id)),
    done: predictions.filter((prediction) => shelfOf(prediction) !== "open"),
  };
  const options: { value: Shown; label: string }[] = [
    { value: "open", label: `可以参加 ${joinable}` },
    ...(wallet ? [{ value: "mine" as const, label: `我参加的 ${shelves.mine.length}` }] : []),
    { value: "done", label: `已截止 ${shelves.done.length}` },
  ];
  const fallback = shelves.open.length || !shelves.done.length ? "open" : "done";
  const shown = options.find(({ value }) => value === params.get("show"))?.value ?? fallback;
  // 都截止了、或一项都没有时，不用再教怎么参加。
  const taught =
    shown === "done"
      ? shelves.done.length > 0
      : shelves[shown].some(({ status }) => status === "open");
  const show = (value: Shown) =>
    setParams(
      (current) => {
        current.set("show", value);
        return current;
      },
      { replace: true }
    );
  return (
    <div className="space-y-6">
      <CEETournamentWallet
        wallet={wallet}
        gamblers={gamblers}
        killLine={killLine}
        onShowMine={shown !== "mine" && shelves.mine.length > 0 ? () => show("mine") : undefined}
      />
      <div className="cee-betting">
        <div className="min-w-0 space-y-4">
          {predictions.length ? (
            <>
              <SegmentedControl
                aria-label="看哪些预测"
                value={shown}
                options={options}
                onValueChange={show}
              />
              {taught ? (
                <CEETournamentHowTo tips={TIPS}>
                  {shown === "open" ? openGuideText(shelves.open) : GUIDE_TEXT[shown]}
                </CEETournamentHowTo>
              ) : null}
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={shown}
                  variants={fadeSwap}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                >
                  <Shelf
                    predictions={shelves[shown]}
                    late={late}
                    wallet={wallet}
                    empty={EMPTY_TEXT[shown]}
                  />
                </motion.div>
              </AnimatePresence>
            </>
          ) : (
            <CEETournamentEmpty icon={Coins}>主办方还没开过预测。</CEETournamentEmpty>
          )}
        </div>
        <CEETournamentPurseBoard
          board={board}
          gamblers={gamblers}
          killLine={killLine}
          wallet={wallet}
        />
      </div>
    </div>
  );
}
