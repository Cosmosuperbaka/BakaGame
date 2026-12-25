import type { ReactNode } from "react";
import { Dialog, DialogContent, DialogHeader } from "@/components/ui/Dialog";
import type { OriginPoint } from "@/lib/motion/Origin";
import {
  chronicleLine,
  chronicleMatchup,
  daysText,
  type ChronicleHeat,
  type ChronicleStage,
} from "@/lib/tournament/Chronicle";
import { CEETournamentDialogTitle } from "../CEETournamentDialogTitle";
import { CEETournamentFact } from "../CEETournamentFact";
import { CEETournamentMatchScore } from "../matchDialog/CEETournamentMatchScore";
import { useCEETournamentScope } from "../CEETournamentScope";

function HeatDetail({ entry }: { entry: ChronicleHeat }) {
  const { entrants } = useCEETournamentScope();
  const { heat, title } = entry;
  const matchup = chronicleMatchup(entry, entrants);
  const lines = new Map(
    heat.sides.map((side) => [side.entrantId, chronicleLine(side, heat, entrants)])
  );
  const games = heat.games.map(({ scores, extra, winner }) => ({
    scores,
    extra,
    note: scores[0] === scores[1] && !extra ? `${matchup.rows[winner]!.name} 胜` : null,
  }));
  const facts: Array<{ term: string; text: ReactNode }> = [
    { term: "日期", text: daysText([heat.day]) },
    { term: "赛制", text: heat.bestOf > 1 ? `BO${heat.bestOf}` : "" },
    // 只取一名的就是决赛，名次已经写明了。
    {
      term: "胜负",
      text: heat.up > 1 && matchup.cut ? `前 ${heat.up} 名${heat.record ? "记一胜" : "晋级"}` : "",
    },
    { term: "说明", text: heat.note },
  ].filter(({ text }) => text);
  return (
    <>
      <DialogHeader>
        <CEETournamentDialogTitle title={title} />
      </DialogHeader>
      <CEETournamentMatchScore matchup={matchup} lines={lines} games={games} />
      {facts.length ? (
        <dl className="space-y-2 border-t pt-4 font-ui text-sm">
          {facts.map(({ term, text }) => (
            <CEETournamentFact key={term} term={term}>
              {text}
            </CEETournamentFact>
          ))}
        </dl>
      ) : null}
      {heat.review ? (
        <p className="border-t pt-4 text-sm leading-relaxed text-muted-foreground">{heat.review}</p>
      ) : null}
    </>
  );
}

/** 点开往届的一场：各局比分、谁出场、分是怎么来的。 */
export function CEETournamentChronicleDialog({
  open,
  stages,
  heatId,
  origin,
  onClose,
}: {
  open: boolean;
  stages: readonly ChronicleStage[];
  heatId: string | null;
  origin: OriginPoint | null;
  onClose: () => void;
}) {
  const entry = stages.flatMap(({ heats }) => heats).find(({ id }) => id === heatId);
  return (
    <Dialog open={open} origin={origin} onOpenChange={(next) => next || onClose()}>
      <DialogContent>{entry ? <HeatDetail entry={entry} /> : null}</DialogContent>
    </Dialog>
  );
}
