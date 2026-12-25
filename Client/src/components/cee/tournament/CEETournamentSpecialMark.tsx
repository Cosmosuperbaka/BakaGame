import { ScrollText } from "lucide-react";
import { cn } from "@/lib/Utils";

/** 这个阶段或这一场的规则和通用的不一样。具体哪里不同由所在的卡片说明。 */
export function CEETournamentSpecialMark({
  room = "text",
  className,
}: {
  /** `icon` 只画图标；`fit` 占满一行里余下的宽，写得下字就写，写不下只画图标。 */
  room?: "text" | "icon" | "fit";
  className?: string;
}) {
  return (
    <span
      className={cn(
        "text-xs font-normal text-muted-foreground",
        room === "fit" ? "cee-mark-fit" : "flex shrink-0 items-center gap-1",
        className
      )}
    >
      <ScrollText aria-hidden="true" className="size-3.5 shrink-0" />
      <span className={cn(room === "icon" && "sr-only")}>另有规定</span>
    </span>
  );
}
