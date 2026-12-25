import type { CEETournamentPredictionsView, CEETournamentWalletView } from "@bakagame/shared";
import { useCEETournamentPickSweep } from "@/hooks/UseCEETournamentPickDraft";
import { pickemStages, type PickemPrediction } from "@/lib/tournament/Pickem";
import {
  isBetPrediction,
  PREDICTION_STATUS_TEXT,
  type BetPrediction,
} from "@/lib/tournament/Predictions";
import { useCEETournamentStore } from "@/stores/UseCEETournamentStore";
import { CEETournamentPanel } from "../CEETournamentPanel";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentBetPage } from "./CEETournamentBetPage";
import { CEETournamentCoinPage } from "./CEETournamentCoinPage";
import { CEETournamentBetTitle, CEETournamentPlays } from "./CEETournamentPlays";
import { useCEETournamentLateClosings } from "./UseCEETournamentLateClosings";
import "../CEETournament.css";

const openIn = (rows: readonly { status: string }[]) =>
  rows.filter(({ status }) => status === "open").length;

function coinNote(rows: readonly PickemPrediction[]): string {
  const open = openIn(rows);
  if (open) return `${open} 个可以挑`;
  if (rows.some(({ status }) => status === "waiting")) return PREDICTION_STATUS_TEXT.waiting;
  return rows.every(({ status }) => status === "void") ? "都作废了" : "都截止了";
}
function betNote(rows: readonly BetPrediction[], wallet: CEETournamentWalletView | null): string {
  if (wallet?.claimable) return "保底还没捡";
  const open = openIn(rows);
  return open ? `${open} 项可以押` : "暂时没有";
}

function Predictions({ data }: { data: CEETournamentPredictionsView }) {
  const { view, now } = useCEETournamentScope();
  const wallet = useCEETournamentStore((store) => store.wallet);
  const { coin, predictions } = data;
  useCEETournamentPickSweep(view.id, predictions);
  const late = useCEETournamentLateClosings(predictions, now);
  const picks = pickemStages(predictions, view.stages);
  const bets = predictions.filter(isBetPrediction);
  const betting = (
    <CEETournamentBetPage data={data} predictions={bets} late={late} wallet={wallet} />
  );
  // 开着，但阶段都从赛制里去掉了、又没人参加过：重新放进来之前没有东西可看。
  if (!coin || !picks.length)
    return (
      <>
        <CEETournamentBetTitle />
        {betting}
      </>
    );
  return (
    <CEETournamentPlays
      label="玩哪一种"
      first={openIn(bets) && !openIn(picks) ? "bet" : "coin"}
      coin={wallet?.coin ?? undefined}
      pages={{
        coin: {
          note: coinNote(picks),
          content: (
            <CEETournamentCoinPage
              tiers={coin.tiers}
              predictions={picks}
              late={late}
              wallet={wallet}
            />
          ),
        },
        bet: { note: betNote(bets, wallet), content: betting },
      }}
    />
  );
}

/** 立刻捡钱：赛事通行证挑谁出线，猜过的阶段越多硬币越高级；Bakabet 猜赛果，猜中了按倍率拿回。 */
export function CEETournamentPredictionsTab() {
  return (
    <CEETournamentPanel panel="predictions">
      {(data) => <Predictions data={data} />}
    </CEETournamentPanel>
  );
}
