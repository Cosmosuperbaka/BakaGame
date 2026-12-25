import { Coins } from "lucide-react";
import type {
  CEETournamentPredictionsView,
  CEETournamentPredictionView,
  CEETournamentWalletView,
} from "@bakagame/shared";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useCEETournamentPickSweep } from "@/hooks/UseCEETournamentPickDraft";
import { useTabSearchParams } from "@/hooks/UseTabSearchParams";
import { joinedIds, shelfOf } from "@/lib/tournament/Betting";
import { useCEETournamentStore } from "@/stores/UseCEETournamentStore";
import { CEETournamentBetResults } from "./CEETournamentBetResults";
import { CEETournamentHowTo } from "./CEETournamentHowTo";
import { CEETournamentMarkets } from "./CEETournamentMarkets";
import { CEETournamentPanel } from "../CEETournamentPanel";
import { CEETournamentPickem } from "./CEETournamentPickem";
import { CEETournamentPurseBoard } from "./CEETournamentPurseBoard";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentEmpty, CEETournamentSection } from "../CEETournamentShell";
import { CEETournamentWallet } from "./CEETournamentWallet";
import { useCEETournamentLateClosings } from "./UseCEETournamentLateClosings";
import "../CEETournament.css";

type Prediction = CEETournamentPredictionView;
/** 看哪些：能参加的、自己参加的、截止了的。 */
type Shown = "open" | "mine" | "done";

const GUIDE_TEXT: Record<Shown, string> = {
  open: "点一个选项押积分。押中了，拿回押的积分 × 截止时的倍率；截止前倍率会变。",
  mine: "押过的还能加注，不能改押别的。",
  done: "打完自动结算；主办方出的题，等主办方公布。",
};
/** 还能动的只有出线竞猜时换一句：它不押积分。 */
const PICKEM_GUIDE = "点名字放进格子，挑好了记得保存。";
/** 列表上面教怎么参加的一句；都截止了、或一项都没有时不用教。 */
function guideOf(shown: Shown, predictions: readonly Prediction[]): string | null {
  if (shown === "done") return predictions.length ? GUIDE_TEXT.done : null;
  const open = predictions.filter(({ status }) => status === "open");
  if (!open.length) return null;
  return open.every(({ spec }) => spec.kind === "pickem") ? PICKEM_GUIDE : GUIDE_TEXT[shown];
}
const EMPTY_TEXT: Record<Shown, string> = {
  open: "现在没有能参加的，等主办方开新的。",
  mine: "你还没参加过，挑一项试试。",
  done: "还没有截止的。",
};

/** 出线竞猜单独成块，其余按对局归组；有了结果的收成一行一项。 */
function Shelf({
  predictions,
  late,
  wallet,
  empty,
}: {
  predictions: readonly Prediction[];
  late: ReadonlySet<string>;
  wallet: CEETournamentWalletView | null;
  empty: string;
}) {
  if (!predictions.length) return <CEETournamentEmpty icon={Coins}>{empty}</CEETournamentEmpty>;
  const bets = predictions.filter(({ spec }) => spec.kind !== "pickem");
  const settled = bets.filter((prediction) => shelfOf(prediction) === "settled");
  const active = bets.filter((prediction) => shelfOf(prediction) !== "settled");
  return (
    <div className="space-y-6">
      {predictions.map((prediction) =>
        prediction.spec.kind === "pickem" ? (
          <CEETournamentPickem
            key={prediction.id}
            prediction={prediction}
            spec={prediction.spec}
            late={late.has(prediction.id)}
            wallet={wallet}
          />
        ) : null
      )}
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

function Predictions({ data }: { data: CEETournamentPredictionsView }) {
  const { view, now } = useCEETournamentScope();
  const wallet = useCEETournamentStore((store) => store.wallet);
  const [params, setParams] = useTabSearchParams();
  const { predictions, board, gamblers } = data;
  useCEETournamentPickSweep(view.id, predictions);
  const late = useCEETournamentLateClosings(predictions, now);
  const joined = joinedIds(wallet);
  // 和页签上的数字同一个口径：等人选定下来的还押不了，不算。
  const joinable = predictions.filter(({ status }) => status === "open").length;
  const shelves: Record<Shown, Prediction[]> = {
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
  const guide = guideOf(shown, shelves[shown]);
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
      <CEETournamentWallet wallet={wallet} gamblers={gamblers} />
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
              {guide ? <CEETournamentHowTo>{guide}</CEETournamentHowTo> : null}
              <Shelf
                key={shown}
                predictions={shelves[shown]}
                late={late}
                wallet={wallet}
                empty={EMPTY_TEXT[shown]}
              />
            </>
          ) : (
            <CEETournamentEmpty icon={Coins}>
              主办方还没开过预测。开了之后，这里能猜谁赢、谁出线、谁的数据最好。
            </CEETournamentEmpty>
          )}
        </div>
        <CEETournamentPurseBoard board={board} gamblers={gamblers} wallet={wallet} />
      </div>
    </div>
  );
}

/** 立即捡钱：用积分猜赛果，猜中了按截止时的倍率拿回；出线竞猜免费。 */
export function CEETournamentPredictionsTab() {
  return (
    <CEETournamentPanel panel="predictions">
      {(data) => <Predictions data={data} />}
    </CEETournamentPanel>
  );
}
