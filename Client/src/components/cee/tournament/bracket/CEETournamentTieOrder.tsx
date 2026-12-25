import { ChevronRight } from "lucide-react";
import type { CEETournamentStageView } from "@bakagame/shared";
import { Badge } from "@/components/ui/Badge";
import { tieOrder } from "@/lib/tournament/Standings";

/** 名次怎么排：从左往右依次比，前一样比不出来才看后一样。 */
export function CEETournamentTieOrder({
  stage,
}: {
  stage: Pick<CEETournamentStageView, "format">;
}) {
  const order = tieOrder(stage);
  if (!order) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-muted-foreground">
      <span>{order.lead}</span>
      <ol className="flex flex-wrap items-center gap-1">
        {order.steps.map((step, index) => (
          <li key={step} className="flex items-center gap-1">
            {index ? <ChevronRight aria-hidden="true" className="size-3" /> : null}
            <Badge variant="muted" size="xs">
              {step}
            </Badge>
          </li>
        ))}
      </ol>
      {order.note ? <span>{order.note}</span> : null}
    </div>
  );
}
