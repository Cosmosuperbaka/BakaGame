import { Fragment } from "react";
import { ChevronRight } from "lucide-react";
import type { CEETournamentFormatKind } from "@bakagame/shared";
import { cn } from "@/lib/Utils";
import { CEETournamentFormatGlyph } from "./CEETournamentFormatGlyph";

/** 同一列最多画几个，再多只写还有几个。 */
const STACK = 3;

/** 一整套赛制的缩略：同时进行的几个阶段叠成一列，从左往右接下去。给看图的人用，文字说明由调用处另写。 */
export function CEETournamentOutline({
  stages,
  className,
}: {
  stages: readonly { layer: number; kind: CEETournamentFormatKind }[];
  className?: string;
}) {
  const layers = [...new Set(stages.map(({ layer }) => layer))].sort((a, b) => a - b);
  return (
    <span
      aria-hidden="true"
      className={cn("flex items-center gap-1 text-muted-foreground", className)}
    >
      {layers.map((layer, index) => {
        const column = stages.filter((stage) => stage.layer === layer);
        const more = column.length - STACK;
        return (
          <Fragment key={layer}>
            {index ? <ChevronRight className="size-3.5 shrink-0 opacity-60" /> : null}
            <span className="flex flex-col items-center gap-1">
              {column.slice(0, STACK).map(({ kind }, at) => (
                <CEETournamentFormatGlyph key={at} kind={kind} />
              ))}
              {more > 0 ? <span className="font-ui text-2xs tabular-nums">+{more}</span> : null}
            </span>
          </Fragment>
        );
      })}
    </span>
  );
}
