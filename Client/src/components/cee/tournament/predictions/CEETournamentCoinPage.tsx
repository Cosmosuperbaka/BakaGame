import { useState } from "react";
import {
  Ban,
  Check,
  CircleDashed,
  Clock,
  Hourglass,
  Minus,
  Pencil,
  X,
  type LucideIcon,
} from "lucide-react";
import type { CEETournamentWalletView } from "@bakagame/shared";
import { CEE_TOURNAMENT_PURSE as PURSE } from "@bakagame/shared/values";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { useCEETournamentPickDraft } from "@/hooks/UseCEETournamentPickDraft";
import { useActiveTabIntoView, useScrollFade } from "@/hooks/UseScrollFade";
import { useTabSearchParams } from "@/hooks/UseTabSearchParams";
import { NO_PICKS } from "@/lib/tournament/Betting";
import {
  currentPickem,
  ownPickOf,
  pickCount,
  type OwnPick,
  type PickemPrediction,
} from "@/lib/tournament/Pickem";
import { PREDICTION_STATUS_TEXT } from "@/lib/tournament/Predictions";
import { cn } from "@/lib/Utils";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentCoinCard } from "./CEETournamentCoinCard";
import { CEETournamentHowTo } from "./CEETournamentHowTo";
import { CEETournamentPickem } from "./CEETournamentPickem";

const RULES = [
  "不押积分，免费参加。每个阶段在第一场开打前挑好，截止前随时能改。",
  "猜对够多，这个阶段就算过；过的阶段越多，硬币越高级。",
  `参加就有铜币；升到银币、金币、钻石币，分别发 ${PURSE.upgrades.join("、")} 积分。`,
  "全胜要一场没输，全败要一场没赢；挑了全胜但输过的，出了线也不算猜对。",
  "有阶段作废时，升级的要求跟着降到剩下的个数。",
];

interface StageState {
  icon: LucideIcon;
  text: string;
  tone: string;
}
const QUIET = "text-muted-foreground";
/** 切换条上每个阶段底下的一句：能不能挑、挑好没有、过没过。 */
function stageState(
  { status, spec }: PickemPrediction,
  own: OwnPick | undefined,
  dirty: boolean
): StageState {
  const absent = { icon: Minus, text: "没参加", tone: QUIET };
  switch (status) {
    case "void":
      return { icon: Ban, text: PREDICTION_STATUS_TEXT.void, tone: QUIET };
    case "settled":
      if (!own) return absent;
      return own.passed
        ? { icon: Check, text: "过了", tone: "text-success" }
        : { icon: X, text: "没过", tone: QUIET };
    case "closed":
      return own ? { icon: Hourglass, text: "等结果", tone: QUIET } : absent;
    case "waiting":
      return { icon: Clock, text: PREDICTION_STATUS_TEXT.waiting, tone: QUIET };
    default: {
      if (dirty) return { icon: Pencil, text: "还没保存", tone: "text-warning" };
      if (!own) return { icon: CircleDashed, text: "可以挑", tone: "text-primary" };
      const { perfect, advance, winless } = own.picks;
      const missing = pickCount(spec) - perfect.length - advance.length - winless.length;
      return missing > 0
        ? { icon: CircleDashed, text: `还能挑 ${missing} 个`, tone: "text-primary" }
        : { icon: Check, text: "挑好了", tone: "text-primary" };
    }
  }
}

const stageName = (
  { spec, cancelled }: PickemPrediction,
  stages: readonly { id: string; name: string }[]
) => cancelled?.place ?? stages.find(({ id }) => id === spec.stageId)?.name ?? "";

function StageTab({
  prediction,
  wallet,
}: {
  prediction: PickemPrediction;
  wallet: CEETournamentWalletView | null;
}) {
  const { view } = useCEETournamentScope();
  const own = ownPickOf(wallet, prediction);
  const { dirty } = useCEETournamentPickDraft(view.id, prediction, own?.picks ?? NO_PICKS);
  const { icon: Icon, text, tone } = stageState(prediction, own, dirty);
  return (
    <TabsTrigger value={prediction.id} className="cee-pick-stage">
      <span className="font-serif text-base font-semibold">
        {stageName(prediction, view.stages)}
      </span>
      <span className={cn("flex items-center gap-1 text-xs tabular-nums", tone)}>
        <Icon aria-hidden="true" className="size-3.5" />
        {text}
      </span>
    </TabsTrigger>
  );
}

/** 上面那句说眼下该做什么，都没有能挑的就说在等什么。 */
function guide(predictions: readonly PickemPrediction[]): string {
  const any = (wanted: string) => predictions.some(({ status }) => status === wanted);
  if (any("open")) return "挑出每个阶段会出线的，点名字放进格子，挑好了记得保存。";
  if (any("waiting")) return "下一个阶段的人选定下来，就能接着挑。";
  if (any("closed")) return "都截止了，打完自动结算。";
  return any("settled") ? "都打完了。" : "放进来的阶段都作废了。";
}

/** 赛事通行证：上面是手里的硬币，下面一次看一个阶段，像 Major 的竞猜那样挑。 */
export function CEETournamentCoinPage({
  tiers,
  predictions,
  late,
  wallet,
}: {
  tiers: readonly number[];
  predictions: readonly PickemPrediction[];
  /** 看着它们截止的几项。 */
  late: ReadonlySet<string>;
  wallet: CEETournamentWalletView | null;
}) {
  const [params, setParams] = useTabSearchParams();
  // 正看着的阶段截止了也不跳走。
  const [initial] = useState(() => currentPickem(predictions)?.id);
  const asked = params.get("pick") ?? initial;
  const shown = predictions.find(({ id }) => id === asked) ?? currentPickem(predictions);
  const [scroller, scrollerRef] = useScrollFade<HTMLDivElement>("x");
  useActiveTabIntoView(scroller, shown?.id ?? "");
  const card = (prediction: PickemPrediction) => (
    <CEETournamentPickem prediction={prediction} late={late.has(prediction.id)} wallet={wallet} />
  );
  return (
    <div className="space-y-6">
      {/* 钱包比预测晚到一步：到了再从头画，才比得出这枚和上次看到的是不是同一枚。 */}
      <CEETournamentCoinCard
        key={wallet ? "own" : "guest"}
        tiers={tiers}
        predictions={predictions}
        wallet={wallet}
      />
      <CEETournamentHowTo rules={RULES}>{guide(predictions)}</CEETournamentHowTo>
      {predictions.length > 1 && shown ? (
        <Tabs
          value={shown.id}
          onValueChange={(next) =>
            setParams(
              (current) => {
                current.set("pick", next);
                return current;
              },
              { replace: true }
            )
          }
        >
          <div ref={scrollerRef} className="scrollbar-hidden scroll-fade-x mb-4">
            <TabsList indicator="tint" aria-label="挑哪个阶段" className="gap-2">
              {predictions.map((prediction) => (
                <StageTab key={prediction.id} prediction={prediction} wallet={wallet} />
              ))}
            </TabsList>
          </div>
          {predictions.map((prediction) => (
            <TabsContent key={prediction.id} value={prediction.id}>
              {card(prediction)}
            </TabsContent>
          ))}
        </Tabs>
      ) : shown ? (
        card(shown)
      ) : null}
    </div>
  );
}
