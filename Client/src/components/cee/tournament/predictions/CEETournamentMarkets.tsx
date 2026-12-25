import { motion } from "framer-motion";
import { ChevronRight } from "lucide-react";
import type { CEETournamentPredictionView, CEETournamentWalletView } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { listContainer, listItem } from "@/lib/motion/Choreography";
import { marketGroups, type MarketGroup } from "@/lib/tournament/Betting";
import { matchEntrants } from "@/lib/tournament/Entrants";
import { predictionPlace } from "@/lib/tournament/Predictions";
import { CEETournamentClosing } from "./CEETournamentClosing";
import { CEETournamentMarket } from "./CEETournamentMarket";
import { useCEETournamentScope } from "../CEETournamentScope";

function GroupHead({
  group: { matchId, predictions },
  late,
  together,
}: {
  group: MarketGroup;
  late: boolean;
  together: boolean;
}) {
  const { view, entrants, openMatch } = useCEETournamentScope();
  const [first] = predictions;
  const match = view.matches.find(({ id }) => id === matchId);
  const names = match ? matchEntrants(match, entrants).map(({ name }) => name) : [];
  const place = predictionPlace(first!.spec, { view, entrants });
  const versus = names.length > 2 ? `${names.length} 方混战` : names.join(" 对 ");
  return (
    <header className="cee-market-head border-b px-4 py-3">
      <div className="min-w-0 flex-1 space-y-0.5">
        <h3 className="truncate font-serif text-lg font-semibold">{versus || place}</h3>
        {versus ? (
          <p className="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground tabular-nums">
            {place}
            {match ? (
              <Button
                variant="ghost"
                size="xs"
                className="-ml-2 text-muted-foreground"
                onClick={(event) => openMatch({ nodeId: match.nodeId, matchId: match.id }, event)}
              >
                看这一场
                <ChevronRight aria-hidden="true" />
              </Button>
            ) : null}
          </p>
        ) : null}
      </div>
      {together ? <CEETournamentClosing prediction={first!} late={late} /> : null}
    </header>
  );
}

/** 还没有结果的各项，同一场的摆在一起，最先截止的在前。 */
export function CEETournamentMarkets({
  predictions,
  late,
  wallet,
}: {
  predictions: readonly CEETournamentPredictionView[];
  /** 看着它们截止的几项。 */
  late: ReadonlySet<string>;
  wallet: CEETournamentWalletView | null;
}) {
  const groups = marketGroups(predictions);
  return (
    <motion.ul
      variants={listContainer(groups.length)}
      initial="initial"
      animate="animate"
      className="space-y-4"
    >
      {groups.map((group) => {
        const [first] = group.predictions;
        const together = group.predictions.every(
          ({ closesAt, status }) =>
            closesAt === first!.closesAt && (status === "closed") === (first!.status === "closed")
        );
        return (
          <motion.li
            key={group.key}
            variants={listItem}
            className="rounded-md border bg-card font-ui"
          >
            <GroupHead group={group} late={late.has(first!.id)} together={together} />
            <div className="space-y-5 px-4 py-4">
              {group.predictions.map((prediction) => (
                <CEETournamentMarket
                  key={prediction.id}
                  prediction={prediction}
                  wallet={wallet}
                  closing={!together}
                  late={late.has(prediction.id)}
                />
              ))}
            </div>
          </motion.li>
        );
      })}
    </motion.ul>
  );
}
