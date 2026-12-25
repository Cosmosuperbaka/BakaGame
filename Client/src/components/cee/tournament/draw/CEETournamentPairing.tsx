import { Lock } from "lucide-react";
import { Link } from "react-router";
import type { CEETournamentStageView } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { tournamentManagePath } from "@/lib/tournament/Labels";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentDrawPlans } from "./CEETournamentDrawPlans";
import { CEETournamentManualRounds } from "./CEETournamentManualRounds";

/** 主办方定这个阶段的对阵：抽签的约时间或直接抽，手动的一场一场排。整个赛制锁定之前都还不能动。 */
export function CEETournamentPairing({ stage }: { stage: CEETournamentStageView }) {
  const { view, self } = useCEETournamentScope();
  const { pairing, status } = stage;
  if (!self?.manage || pairing === "seeded") return null;
  if (view.locked)
    return pairing === "draw" ? (
      <CEETournamentDrawPlans stage={stage} />
    ) : (
      <CEETournamentManualRounds stage={stage} />
    );
  if (status === "finished") return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-dashed px-4 py-2.5 font-ui text-sm">
      <Lock aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <p className="text-muted-foreground">
        整个赛制锁定之后才能{pairing === "draw" ? "抽签" : "排对阵"}。
      </p>
      <Button asChild variant="outline" size="sm" className="ml-auto">
        <Link to={tournamentManagePath(view.id, "format")}>去锁定赛制</Link>
      </Button>
    </div>
  );
}
