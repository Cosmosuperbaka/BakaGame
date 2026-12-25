import { Lock } from "lucide-react";
import type { CEETournamentPredictionView } from "@bakagame/shared";
import { Badge } from "@/components/ui/Badge";
import {
  closesByClock,
  closingText,
  closingWait,
  PREDICTION_STATUS_TEXT,
} from "@/lib/tournament/Predictions";
import { cn } from "@/lib/Utils";
import { useCEETournamentScope } from "../CEETournamentScope";
import "../CEETournament.css";

/** 什么时候截止：先写还有多久，再写凭什么；截止了换成一枚标记。`brief` 只写前一句。 */
export function CEETournamentClosing({
  prediction,
  late = false,
  brief = false,
}: {
  prediction: CEETournamentPredictionView;
  /** 看着它截止的。 */
  late?: boolean;
  brief?: boolean;
}) {
  const { now } = useCEETournamentScope();
  const { status, spec } = prediction;
  const done = status !== "open" && status !== "waiting";
  const { text, soon } = closingWait(prediction, now);
  const next = closesByClock(spec) ? "等主办方公布结果" : "打完就有结果";
  const why = done ? (status === "closed" ? next : "") : closingText(prediction, now);
  return (
    <div className="cee-closing tabular-nums">
      {done ? (
        <Badge variant="secondary">
          <Lock aria-hidden="true" className="size-3" />
          {late ? "刚刚截止" : PREDICTION_STATUS_TEXT[status]}
        </Badge>
      ) : (
        <span className={cn("text-sm", soon ? "font-semibold text-primary" : "text-foreground")}>
          {text}
        </span>
      )}
      {why && !brief ? <span className="text-xs text-muted-foreground">{why}</span> : null}
    </div>
  );
}
