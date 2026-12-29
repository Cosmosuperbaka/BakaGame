import { useEffect, useMemo, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Check, Trophy } from "lucide-react";
import type { CEETournamentStageView } from "@bakagame/shared";
import { isCEETournamentBracket, shareCEETournament } from "@bakagame/shared/values";
import { Hint } from "@/components/ui/Tooltip";
import { useOpenAtCurrent, useScrollFade } from "@/hooks/UseScrollFade";
import { bracketAdvance } from "@/lib/motion/NamedMoves";
import {
  flowIntakeSummary,
  flowStageEstimate,
  flowWaitingEntrants,
  layoutFlow,
  type FlowLink,
} from "@/lib/tournament/Flow";
import {
  groupTitles,
  headStartTexts,
  ranksText,
  stageFacts,
  TOURNAMENT_FORMAT_TEXT,
  TOURNAMENT_PHASE_TEXT,
} from "@/lib/tournament/Labels";
import type { StageCard } from "@/lib/tournament/StageCards";
import { cn } from "@/lib/Utils";
import { CEETournamentLiveDot } from "../CEETournamentMatchCard";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentSpecialMark } from "../CEETournamentSpecialMark";
import { CEETournamentBracket } from "./CEETournamentBracket";
import { CEETournamentGroups } from "./CEETournamentGroups";
import {
  CEETournamentElimination,
  CEETournamentLeagueRounds,
  CEETournamentSwiss,
} from "./CEETournamentRounds";
import { CEETournamentExhibitionTag } from "./CEETournamentStageChart";
import { useCEEEntrantSpotlight } from "./UseCEEEntrantSpotlight";

// ==================== 跨阶段完整流程图 ====================
// 把一条连通赛程里的全部阶段与实际场次铺在同一张画布上，用带名次标签的连线串联跨阶段晋级去向。

const FLOW_METRICS = {
  columnGap: 7.5,
  lead: 4.5,
  rowGap: 2,
  laneHeight: 1.5,
  portGap: 2.25,
};
const EDGE = 0.25;
const SIZE_EPSILON = 0.05;
const rem = (value: number) => `${value}rem`;

type MeasuredSize = { width: number; height: number };

function arrowPath({ x, y }: { x: number; y: number }): string {
  return `M${x - 0.45} ${y - 0.25}L${x - 0.05} ${y}L${x - 0.45} ${y + 0.25}`;
}

/** 为分组阶段按目标组序号分配出口 y，为单场多出口阶段按名次先后分配出口 y。 */
function computeExitY(
  stage: CEETournamentStageView,
  height: number,
  allStages: readonly CEETournamentStageView[]
): Map<string, number> | undefined {
  const outgoing = allStages.flatMap((target) =>
    target.entries.flatMap((entry, index) =>
      entry.kind === "ranks" && entry.stageId === stage.id
        ? [{ key: `${target.id}:${index}`, ranks: entry.ranks }]
        : []
    )
  );
  if (outgoing.length <= 1) return undefined;
  const result = new Map<string, number>();
  if (stage.format.kind === "split") {
    const sizes = shareCEETournament(stage.seats.length, stage.format.groups);
    const ranges = sizes.reduce<Array<[number, number]>>((acc, size) => {
      const start = (acc.at(-1)?.[1] ?? 0) + 1;
      acc.push([start, start + size - 1]);
      return acc;
    }, []);
    const headerOffset = 4.25;
    const bodyHeight = Math.max(2, height - headerOffset - 0.75);
    for (const item of outgoing) {
      const firstRank = Math.min(...item.ranks);
      const groupIndex = ranges.findIndex(([from, to]) => firstRank >= from && firstRank <= to);
      if (groupIndex >= 0) {
        result.set(item.key, headerOffset + ((groupIndex + 0.5) / sizes.length) * bodyHeight);
      }
    }
    return result.size ? result : undefined;
  }
  const sorted = outgoing.toSorted(
    (left, right) => Math.min(...left.ranks) - Math.min(...right.ranks)
  );
  const usable = Math.max(2, height - 4.5);
  sorted.forEach((item, index) => {
    result.set(item.key, 3.5 + ((index + 0.5) / sorted.length) * usable);
  });
  return result;
}

function FlowStageStatus({ status }: { status: CEETournamentStageView["status"] }) {
  if (status === "running") {
    return (
      <span className="flex shrink-0 items-center gap-1.5 text-xs text-primary">
        <CEETournamentLiveDot />
        {TOURNAMENT_PHASE_TEXT.running}
      </span>
    );
  }
  if (status === "finished") {
    return (
      <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
        <Check aria-hidden="true" className="size-3.5" />
        {TOURNAMENT_PHASE_TEXT.finished}
      </span>
    );
  }
  return (
    <span className="shrink-0 text-xs text-muted-foreground">{TOURNAMENT_PHASE_TEXT.upcoming}</span>
  );
}

function FlowStageHeader({
  stage,
  card,
  selected,
  onSelect,
}: {
  stage: CEETournamentStageView;
  card: StageCard;
  selected: boolean;
  onSelect: () => void;
}) {
  const { view } = useCEETournamentScope();
  const facts = [TOURNAMENT_FORMAT_TEXT[stage.format.kind], ...stageFacts(card)].join(" · ");
  const headStarts = headStartTexts(stage.entries, view.stages);
  return (
    <button
      type="button"
      aria-current={selected ? "true" : undefined}
      onClick={onSelect}
      className="flex w-full cursor-pointer flex-col gap-0.5 rounded-md px-1 py-0.5 text-left transition-colors hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <span className="flex w-full items-center gap-2">
        <span className="min-w-0 truncate font-serif text-sm font-semibold text-foreground">
          {stage.name}
        </span>
        {card.special ? (
          <Hint label={`另有规定。${card.special}`}>
            <span className="flex shrink-0">
              <CEETournamentSpecialMark room="icon" />
            </span>
          </Hint>
        ) : null}
        <span className="ml-auto flex shrink-0 items-center">
          <FlowStageStatus status={stage.status} />
        </span>
      </span>
      <span className="line-clamp-1 font-ui text-xs text-muted-foreground tabular-nums">
        {facts}
      </span>
      {headStarts.length ? (
        <span className="line-clamp-1 font-ui text-xs text-foreground/80 tabular-nums">
          {headStarts.join("；")}
        </span>
      ) : null}
    </button>
  );
}

function FlowStageIntake({ stage }: { stage: CEETournamentStageView }) {
  const { view, entrants, own } = useCEETournamentScope();
  const waiting = useMemo(() => flowWaitingEntrants(stage), [stage]);
  const intake = useMemo(() => flowIntakeSummary(stage, view.stages), [stage, view.stages]);
  if (waiting.length) {
    return (
      <div className="space-y-1.5 rounded-md border border-dashed bg-background/60 px-2.5 py-2">
        <p className="font-ui text-xs text-muted-foreground tabular-nums">
          已入围待排 · {waiting.length} {stage.unit === "team" ? "支队伍" : "人"}
        </p>
        <ul className="flex flex-wrap gap-1.5">
          {waiting.map((id) => (
            <li
              key={id}
              data-entrant={id}
              className={cn(
                "rounded-sm border bg-card px-1.5 py-0.5 font-ui text-xs",
                own.has(id) && "border-primary/50 font-semibold text-primary"
              )}
            >
              {entrants.get(id)?.name ?? id}
            </li>
          ))}
        </ul>
      </div>
    );
  }
  if (!intake.length) return null;
  return (
    <p className="rounded-md border border-dashed bg-background/40 px-2.5 py-1.5 font-ui text-xs text-muted-foreground tabular-nums">
      入围：{intake.join("、")}
    </p>
  );
}

/** 上方正在抽签时，流程图中对应的分组阶段只渲染紧凑状态占位，避免重复渲染同名 heading。 */
function FlowSplitCompact({ stage }: { stage: CEETournamentStageView }) {
  const { view } = useCEETournamentScope();
  if (stage.format.kind !== "split") return null;
  const sizes = shareCEETournament(stage.seats.length, stage.format.groups);
  const titles = groupTitles(stage.id, sizes, view.stages);
  const draw = stage.draws[0];
  return (
    <div className="flex flex-col gap-2 rounded-md border border-dashed bg-card/70 px-3 py-2.5 font-ui">
      <div className="flex flex-wrap gap-1.5">
        {titles.map((title) => (
          <span
            key={title}
            className="rounded-sm border bg-background px-2 py-0.5 text-xs text-foreground"
          >
            {title}
          </span>
        ))}
      </div>
      <p className="text-xs text-muted-foreground tabular-nums">
        {draw ? `上方抽签台已揭晓 ${draw.revealed} / ${draw.total}` : "分组在上方抽签台进行"}
      </p>
    </div>
  );
}

function FlowStageContent({
  stage,
  drawingHere,
}: {
  stage: CEETournamentStageView;
  drawingHere: boolean;
}) {
  if (isCEETournamentBracket(stage)) return <CEETournamentBracket stage={stage} embedded />;
  switch (stage.format.kind) {
    case "split":
      return drawingHere ? (
        <FlowSplitCompact stage={stage} />
      ) : (
        <CEETournamentGroups stage={stage} stacked />
      );
    case "swiss":
      return <CEETournamentSwiss stage={stage} embedded />;
    case "league":
      return <CEETournamentLeagueRounds stage={stage} embedded />;
    default:
      return <CEETournamentElimination stage={stage} embedded />;
  }
}

function FlowLinksLayer({
  width,
  height,
  links,
  own,
  reduced,
}: {
  width: number;
  height: number;
  links: readonly FlowLink[];
  own: ReadonlySet<string>;
  reduced: boolean | null;
}) {
  const drawing = reduced ? bracketAdvance.still : bracketAdvance.transition;
  return (
    <>
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: rem(width), height: rem(height) }}
        fill="none"
        stroke="currentColor"
        strokeWidth={0.075}
      >
        {links.map((link) => {
          const hasOwn = link.entrantIds.some((id) => own.has(id));
          const entrantsAttr = link.entrantIds.length ? link.entrantIds.join(" ") : undefined;
          const arrow = arrowPath(link.end);
          return (
            <g key={link.key}>
              <path d={link.path} className="cee-link" />
              <path d={arrow} className="cee-link cee-flow-arrow" />
              <motion.path
                d={link.path}
                data-entrants={entrantsAttr}
                initial={false}
                animate={link.passed ? bracketAdvance.passed : bracketAdvance.waiting}
                transition={drawing}
                className={cn("cee-link-passed", hasOwn && "text-primary")}
              />
              <path
                d={arrow}
                data-entrants={entrantsAttr}
                className={cn(
                  "cee-flow-arrow",
                  link.passed ? (hasOwn ? "text-primary" : "cee-link-passed") : "cee-link"
                )}
              />
            </g>
          );
        })}
      </svg>
      {links.map((link) => {
        if (link.hideLabel) return null;
        const hasOwn = link.entrantIds.some((id) => own.has(id));
        const entrantsAttr = link.entrantIds.length ? link.entrantIds.join(" ") : undefined;
        return (
          <div
            key={link.key}
            data-entrants={entrantsAttr}
            className={cn(
              "cee-flow-pill pointer-events-none absolute flex items-center gap-1 rounded-sm border bg-background/95 px-1.5 py-0.5 font-ui text-xs text-muted-foreground tabular-nums transition-colors",
              link.passed && "border-foreground/25 text-foreground/85",
              link.passed && hasOwn && "border-primary/40 text-primary"
            )}
            style={{
              left: rem(link.label.x + 0.5),
              top: rem(link.label.y - 1.55),
              maxWidth: rem(FLOW_METRICS.columnGap - 0.5),
            }}
          >
            <span className="truncate">{ranksText(link.ranks)}</span>
            {link.headStart > 0 ? (
              <span className="shrink-0 text-foreground/75">· 带 {link.headStart} 分</span>
            ) : null}
          </div>
        );
      })}
    </>
  );
}

/** 整条连通赛程的完整对阵流程图：阶段区块内渲染真实场次，跨阶段连线标明晋级名次与去向。 */
export function CEETournamentFlowBoard({
  track,
  cards,
  selectedId,
  activeDrawStageId,
  onSelectStage,
}: {
  track: readonly CEETournamentStageView[];
  cards: readonly StageCard[];
  selectedId: string;
  activeDrawStageId: string | null;
  onSelectStage: (stageId: string) => void;
}) {
  const { own } = useCEETournamentScope();
  const spotlight = useCEEEntrantSpotlight<HTMLDivElement>();
  const reduced = useReducedMotion();
  const [scrollerRef, ref] = useScrollFade<HTMLDivElement>("x");
  useOpenAtCurrent(scrollerRef);
  const [measured, setMeasured] = useState<Readonly<Record<string, MeasuredSize>>>({});

  const trackKey = track.map(({ id }) => id).join(",");
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || typeof ResizeObserver === "undefined") return;
    const readRootFontSize = () =>
      parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const observer = new ResizeObserver((entries) => {
      const rootPx = readRootFontSize();
      setMeasured((prev) => {
        let changed = false;
        const next: Record<string, MeasuredSize> = { ...prev };
        for (const entry of entries) {
          const element = entry.target as HTMLElement;
          const id = element.dataset.flowStage;
          if (!id) continue;
          const rect = element.getBoundingClientRect();
          const width = (rect.width || element.offsetWidth) / rootPx;
          const height = (rect.height || element.offsetHeight) / rootPx;
          if (!width || !height) continue;
          const old = next[id];
          if (
            old &&
            Math.abs(old.width - width) < SIZE_EPSILON &&
            Math.abs(old.height - height) < SIZE_EPSILON
          ) {
            continue;
          }
          next[id] = { width, height };
          changed = true;
        }
        return changed ? next : prev;
      });
    });
    for (const element of scroller.querySelectorAll<HTMLElement>("[data-flow-stage]")) {
      observer.observe(element);
    }
    return () => observer.disconnect();
  }, [scrollerRef, trackKey, activeDrawStageId]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    const target = scroller?.querySelector<HTMLElement>(`[data-flow-stage="${selectedId}"]`);
    target?.scrollIntoView?.({
      block: "nearest",
      inline: "nearest",
      behavior: reduced ? "auto" : "smooth",
    });
  }, [scrollerRef, selectedId, reduced]);

  const cardById = useMemo(() => new Map(cards.map((card) => [card.id, card])), [cards]);
  const stageById = useMemo(() => new Map(track.map((stage) => [stage.id, stage])), [track]);
  const layout = useMemo(
    () =>
      layoutFlow(track, {
        ...FLOW_METRICS,
        sizeOf: (stageId) => {
          const stage = stageById.get(stageId)!;
          const size = measured[stageId] ?? flowStageEstimate(stage, activeDrawStageId);
          return {
            ...size,
            exitY: computeExitY(stage, size.height, track),
          };
        },
      }),
    [track, stageById, measured, activeDrawStageId]
  );

  return (
    <div
      ref={ref}
      role="region"
      aria-label="完整对阵流程图"
      tabIndex={0}
      className="scrollbar-hidden scroll-fade-x pb-3 pt-1"
    >
      <div
        className="cee-spotlight relative"
        style={{ width: rem(layout.width + EDGE), height: rem(layout.height + EDGE) }}
        {...spotlight}
      >
        <FlowLinksLayer
          width={layout.width}
          height={layout.height}
          links={layout.links}
          own={own}
          reduced={reduced}
        />
        {layout.stages.map(({ stageId, x, y }) => {
          const stage = stageById.get(stageId);
          const card = cardById.get(stageId);
          if (!stage || !card) return null;
          const selected = stageId === selectedId;
          return (
            <div
              key={stageId}
              data-flow-stage={stageId}
              data-current={selected ? "" : undefined}
              className={cn(
                "cee-flow-stage absolute flex w-max flex-col gap-3 rounded-lg border px-3 py-3 transition-colors",
                selected ? "border-primary/65 bg-primary/[0.04]" : "border-border/75 bg-muted/20"
              )}
              style={{ left: rem(x), top: rem(y) }}
            >
              <FlowStageHeader
                stage={stage}
                card={card}
                selected={selected}
                onSelect={() => onSelectStage(stageId)}
              />
              <FlowStageIntake stage={stage} />
              <FlowStageContent stage={stage} drawingHere={stageId === activeDrawStageId} />
              {card.progress?.champion ? (
                <p className="flex items-center gap-1.5 border-t border-dashed pt-2 font-ui text-sm font-semibold">
                  <Trophy aria-hidden="true" className="size-4 shrink-0 text-primary" />
                  <span className="sr-only">冠军</span>
                  <span className="min-w-0 truncate">{card.progress.champion}</span>
                </p>
              ) : null}
              {card.exhibitions.length ? (
                <div className="flex flex-wrap justify-end gap-2">
                  {card.exhibitions.map((match) => (
                    <CEETournamentExhibitionTag
                      key={match.id}
                      match={match}
                      className="rounded-md"
                    />
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
