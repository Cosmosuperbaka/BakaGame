import type { ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { useOpenAtCurrent, useScrollFade } from "@/hooks/UseScrollFade";
import { bracketAdvance } from "@/lib/motion/NamedMoves";
import type { BracketLayout, BracketLink, BracketNode } from "@/lib/tournament/Bracket";
import { cn } from "@/lib/Utils";
import { useCEETournamentScope } from "../CEETournamentScope";
import { useCEEEntrantSpotlight } from "./UseCEEEntrantSpotlight";

/** 卡片与四周的间距，单位 rem：字号跟着用户的设置放大时，卡片一起放大。排布函数给的是格。 */
const CARD = { width: 12, height: 5.125 };
const GAP = { x: 2.25, y: 0.875 };
const COLUMN = CARD.width + GAP.x;
const ROW = CARD.height + GAP.y;
/** 轮次名与分区名各占的一行。 */
const ROUND_TITLE = 2;
const REGION_TITLE = 2.25;
const CORNER = 0.4;
const LINE = 0.0625;

const leftOf = (column: number) => column * COLUMN;
const rem = (value: number) => `${value}rem`;

/** 折线：从前一场的右缘水平走到后一场跟前，转上去再进它的左缘。拐角取圆。 */
function linkPath({ from, to }: BracketLink<BracketNode>, top: number): string {
  const startX = leftOf(from.column) + CARD.width;
  const endX = leftOf(to.column);
  const startY = top + from.row * ROW;
  const endY = top + to.row * ROW;
  const drop = endY - startY;
  if (Math.abs(drop) < 0.05) return `M${startX} ${startY}H${endX}`;
  const turn = endX - GAP.x / 2;
  const radius = Math.min(CORNER, Math.abs(drop) / 2);
  const step = Math.sign(drop) * radius;
  return [
    `M${startX} ${startY}`,
    `H${turn - radius}`,
    `Q${turn} ${startY} ${turn} ${startY + step}`,
    `V${endY - step}`,
    `Q${turn} ${endY} ${turn + radius} ${endY}`,
    `H${endX}`,
  ].join("");
}

/**
 * 淘汰树的画法：分区名、轮次名、连线与按格摆好的卡片。决出胜者后，他走的那段线从这一场画到下一场。
 * 宽过视口时横向滚动，打开就停在 `current` 那一场；卡片按列、再按行排进文档，键盘逐轮走。
 */
export function CEETournamentBracketTree<Node extends BracketNode>({
  label,
  layout,
  current = null,
  embedded = false,
  winnerOf,
  children,
}: {
  label: string;
  layout: BracketLayout<Node>;
  /** 眼下该看的那一场；都打完了没有。 */
  current?: string | null;
  /** 嵌入跨阶段完整流程图时，不自建滚动区与聚光容器。 */
  embedded?: boolean;
  winnerOf: (node: Node) => string | null;
  children: (node: Node) => ReactNode;
}) {
  const { own } = useCEETournamentScope();
  const spotlight = useCEEEntrantSpotlight<HTMLDivElement>();
  const reduced = useReducedMotion();
  const [scrollerRef, ref] = useScrollFade<HTMLDivElement>("x");
  useOpenAtCurrent(scrollerRef);

  const double = layout.regions.some((region) => region.title !== null);
  const header = ROUND_TITLE + (double ? REGION_TITLE : 0);
  const width = leftOf(layout.columns) - GAP.x;
  const height = header + layout.rows * ROW;
  const canvas = (
    <div
      className={cn(!embedded && "cee-spotlight", "relative")}
      style={{ width: rem(width), height: rem(height) }}
      {...(embedded ? undefined : spotlight)}
    >
      {layout.regions.map((region) => (
        <div key={region.title ?? "tree"} aria-hidden="true">
          {region.rounds.map((round) => (
            <p
              key={round.column}
              className="absolute flex items-baseline justify-between gap-2 px-1 font-ui text-sm"
              style={{
                top: rem(region.top * ROW + (double ? REGION_TITLE : 0)),
                left: rem(leftOf(round.column)),
                width: rem(CARD.width),
              }}
            >
              <span className="truncate">{round.title}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{round.note}</span>
            </p>
          ))}
        </div>
      ))}
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: rem(width), height: rem(height) }}
        fill="none"
        stroke="currentColor"
        strokeWidth={LINE}
      >
        {layout.links.map((link) => {
          const winner = winnerOf(link.from.node);
          const path = linkPath(link, header);
          return (
            <g key={`${link.from.node.id}-${link.to.node.id}`}>
              <path d={path} className="cee-link" />
              <motion.path
                d={path}
                data-entrant={winner ?? undefined}
                initial={false}
                animate={winner ? bracketAdvance.passed : bracketAdvance.waiting}
                transition={reduced ? bracketAdvance.still : bracketAdvance.transition}
                className={cn("cee-link-passed", winner && own.has(winner) && "text-primary")}
              />
            </g>
          );
        })}
      </svg>
      <ol>
        {layout.cells.map(({ node, column, row }) => (
          <li
            key={node.id}
            data-current={node.id === current ? "" : undefined}
            // 没有日期可写的卡片矮一行，摆在格子正中才对得上连线。
            className="absolute flex flex-col justify-center"
            style={{
              left: rem(leftOf(column)),
              top: rem(header + row * ROW - CARD.height / 2),
              width: rem(CARD.width),
              height: rem(CARD.height),
            }}
          >
            {children(node)}
          </li>
        ))}
      </ol>
    </div>
  );
  const tree = embedded ? (
    canvas
  ) : (
    <div
      ref={ref}
      role="region"
      aria-label={label}
      tabIndex={0}
      className="scrollbar-hidden scroll-fade-x pb-2"
    >
      {canvas}
    </div>
  );
  if (!double) return tree;
  // 分区名不随图横滑，也不被两头的淡出盖住：写在滚动区外面，压在图上空出来的那一行。
  return (
    <div className="relative">
      {tree}
      {layout.regions.map(({ title, top }) => (
        <p
          key={title}
          aria-hidden="true"
          className="pointer-events-none absolute left-0 font-serif text-base font-semibold"
          style={{ top: rem(top * ROW) }}
        >
          {title}
        </p>
      ))}
    </div>
  );
}
