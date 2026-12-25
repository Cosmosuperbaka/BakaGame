import { Crown } from "lucide-react";
import { cn } from "@/lib/Utils";

/** 名次：第一名皇冠，二三名圈里写数字，其余只写数字；`plain` 时前三名也只写数字（许多人并列时）。 */
export function RankMark({ rank, plain = false }: { rank: number; plain?: boolean }) {
  const medal = rank <= 3 && !plain;
  return (
    <span
      role="img"
      aria-label={`第 ${rank} 名`}
      className={cn(
        "flex size-7 shrink-0 items-center justify-center font-serif text-sm tabular-nums",
        !medal && "text-muted-foreground",
        medal && "rounded-full border font-semibold",
        medal && (rank === 1 ? "border-primary/50 bg-primary/10 text-primary" : "bg-muted")
      )}
    >
      {medal && rank === 1 ? <Crown className="size-4" aria-hidden="true" /> : rank}
    </span>
  );
}
