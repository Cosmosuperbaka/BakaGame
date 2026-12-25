import type { CEETournamentFormat } from "@bakagame/shared";
import { cn } from "@/lib/Utils";

/** 每种赛制一张小图：看形状就知道怎么打，不必读完字。 */
const PATHS: Record<CEETournamentFormat["kind"], string> = {
  // 四进二、二进一。
  single: "M2 2.5h6v5H2M2 12.5h6v5H2M8 5h7v10H8M15 10h11",
  // 上面一棵树是胜者组，下面一条是败者组，最后汇到一处。
  double: "M2 2h6v5H2M8 4.5h10M2 13h5v5H2M7 15.5h4v-3h7M18 4.5v8M18 8.5h8",
  // 战绩格一列列铺开又收拢。
  swiss: "M3 10h.01M9 6.5h.01M9 13.5h.01M15 3h.01M15 10h.01M15 17h.01M21 6.5h.01M21 13.5h.01",
  // 每两方都碰面的对阵表。
  league: "M4 2.5h20v15H4zM4 7.5h20M4 12.5h20M10.7 2.5v15M17.3 2.5v15",
  // 一路分成几路。
  split: "M2 10h7M9 10c5 0 3-7 9-7h8M9 10h17M9 10c5 0 3 7 9 7h8",
};

export function CEETournamentFormatGlyph({
  kind,
  className,
}: {
  kind: CEETournamentFormat["kind"];
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 28 20"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth={kind === "swiss" ? 4 : 1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("h-5 w-7 shrink-0", className)}
    >
      <path d={PATHS[kind]} />
    </svg>
  );
}
