import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/Utils";

export interface CEETournamentTip {
  icon: LucideIcon;
  /** 这一条说的是什么，两三个字。 */
  lead: string;
  text: string;
}

/** 说明拆成一条一条：图标和加重的开头让人先找到要看的那条，后面只写必要的话。 */
export function CEETournamentTips({
  tips,
  inline = false,
  className,
}: {
  tips: readonly CEETournamentTip[];
  /** 三两条短的排成一行，放不下再折。 */
  inline?: boolean;
  className?: string;
}) {
  return (
    <ul
      className={cn(
        "font-ui text-muted-foreground",
        inline
          ? "flex flex-wrap gap-x-5 gap-y-1.5 text-xs leading-relaxed"
          : "grid gap-x-8 gap-y-2.5 text-sm sm:grid-cols-2",
        className
      )}
    >
      {tips.map(({ icon: Icon, lead, text }) => (
        <li key={lead} className="flex items-start gap-2">
          <Icon
            aria-hidden="true"
            className={cn("shrink-0 text-primary", inline ? "mt-0.5 size-3.5" : "mt-0.5 size-4")}
          />
          <span className="min-w-0">
            <span className="font-semibold text-foreground">{lead}</span> {text}
          </span>
        </li>
      ))}
    </ul>
  );
}
