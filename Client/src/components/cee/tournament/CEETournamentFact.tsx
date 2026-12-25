import type { ReactNode } from "react";
import { cn } from "@/lib/Utils";

/** 说明列表里的一项：左边是什么，右边是内容。放在 `dl` 里。 */
export function CEETournamentFact({
  term,
  className,
  children,
}: {
  term: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("cee-fact grid gap-2", className)}>
      <dt className="text-muted-foreground">{term}</dt>
      <dd className="min-w-0 break-words tabular-nums">{children}</dd>
    </div>
  );
}
