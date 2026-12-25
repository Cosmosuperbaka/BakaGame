import { Badge } from "@/components/ui/Badge";
import type { MatchName } from "@/lib/tournament/Locate";
import { cn } from "@/lib/Utils";

/** 这是哪一场：在哪个阶段写成标签，第几轮第几场加重。字号随外层，只用行内元素，可以放进按钮里。 */
export function CEETournamentMatchName({
  name: { tag, title },
  className,
}: {
  name: MatchName;
  className?: string;
}) {
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5", className)}>
      {tag ? (
        <Badge variant="muted" size="xs" className="min-w-0">
          <span className="truncate">{tag}</span>
        </Badge>
      ) : null}
      <span className="min-w-0 shrink-0 truncate font-semibold text-foreground">{title}</span>
    </span>
  );
}
