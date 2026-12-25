import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { Badge } from "@/components/ui/Badge";
import { cn } from "@/lib/Utils";

/**
 * 总比分下面的加时比分。双方都到赛点就进加时，常规时间可以差着几分，胜负只看这一行，所以比周围的小字重。
 * 只用行内元素，可以放进按钮里。
 */
export function CEETournamentOvertime({
  scores: [left, right],
  className,
}: {
  scores: readonly (number | null)[];
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 font-ui text-sm font-semibold text-foreground tabular-nums",
        className
      )}
    >
      <Badge variant="restricted" size="xs">
        加时
      </Badge>
      <span>
        <AnimatedNumber value={left ?? 0} /> : <AnimatedNumber value={right ?? 0} />
      </span>
    </span>
  );
}
