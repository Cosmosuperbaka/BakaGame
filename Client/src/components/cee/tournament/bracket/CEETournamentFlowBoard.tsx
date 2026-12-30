import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Check, ChevronLeft, ChevronRight, LocateFixed, Trophy, X } from "lucide-react";
import type { CEETournamentStageView } from "@bakagame/shared";
import { isCEETournamentBracket, shareCEETournament } from "@bakagame/shared/values";
import { Button } from "@/components/ui/Button";
import { PresenceBoundary } from "@/components/ui/PresenceBoundary";
import { Hint } from "@/components/ui/Tooltip";
import { useMinWidth } from "@/hooks/UseMinWidth";
import { useScrollFade } from "@/hooks/UseScrollFade";
import { listItem, playerRelayout } from "@/lib/motion/Choreography";
import { headerTappable, tappable } from "@/lib/motion/Feedback";
import { bracketAdvance, fadeSwap, receiptMark } from "@/lib/motion/NamedMoves";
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

const FLOW_METRICS_WIDE = {
  columnGap: 7.5,
  lead: 4.5,
  rowGap: 2,
  laneHeight: 1.5,
  portGap: 2.25,
};
const FLOW_METRICS_NARROW = {
  columnGap: 5.25,
  lead: 3.25,
  rowGap: 1.25,
  laneHeight: 1.25,
  portGap: 1.85,
};
const EDGE = 0.25;
const SIZE_EPSILON = 0.05;
const DRAG_THRESHOLD = 6;
const LEAD_WIDE_PX = 48;
const LEAD_NARROW_PX = 20;
const VISIBLE_MARGIN_PX = 12;
const INTERACTIVE_SELECTOR =
  'button, a, input, select, textarea, [role="button"], [role="radio"], [role="tab"]';
const rem = (value: number) => `${value}rem`;

/** 仅调整流程图自身的横向 scrollLeft，绝不触发外层竖向滚动把赛制图与阶段头带出视口。 */
function scrollStageHorizontally(
  scroller: HTMLDivElement,
  target: HTMLElement,
  { wide, smooth }: { wide: boolean; smooth: boolean }
): void {
  const maxScroll = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
  if (maxScroll <= 1) return;
  const bounds = scroller.getBoundingClientRect();
  const rect = target.getBoundingClientRect();
  const leadPx = wide ? LEAD_WIDE_PX : LEAD_NARROW_PX;
  let nextLeft: number;
  if (!wide) {
    nextLeft = scroller.scrollLeft + (rect.left - bounds.left) - leadPx;
  } else if (
    rect.left >= bounds.left + VISIBLE_MARGIN_PX &&
    rect.right <= bounds.right - VISIBLE_MARGIN_PX
  ) {
    return;
  } else if (rect.left < bounds.left + VISIBLE_MARGIN_PX || rect.width >= bounds.width) {
    nextLeft = scroller.scrollLeft + (rect.left - bounds.left) - leadPx;
  } else {
    nextLeft = scroller.scrollLeft + (rect.right - bounds.right) + leadPx;
  }
  const clamped = Math.max(0, Math.min(maxScroll, nextLeft));
  if (Math.abs(clamped - scroller.scrollLeft) <= 1) return;
  if (typeof scroller.scrollTo === "function") {
    scroller.scrollTo({ left: clamped, behavior: smooth ? "smooth" : "auto" });
  } else {
    scroller.scrollLeft = clamped;
  }
}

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

/** 实测各阶段真实宽高，等全部阶段完成首轮测量后再开启布局补间，避免首帧跳动。 */
function useFlowMeasure(
  scrollerRef: RefObject<HTMLDivElement | null>,
  trackKey: string,
  activeDrawStageId: string | null
) {
  const [state, setState] = useState<{
    sizes: Readonly<Record<string, MeasuredSize>>;
    settled: boolean;
  }>({ sizes: {}, settled: false });

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || typeof ResizeObserver === "undefined") return;
    const stageIds = trackKey.split(",").filter(Boolean);
    const readRootFontSize = () =>
      parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const observer = new ResizeObserver((entries) => {
      const rootPx = readRootFontSize();
      setState((prev) => {
        let changed = false;
        const nextSizes: Record<string, MeasuredSize> = { ...prev.sizes };
        for (const entry of entries) {
          const element = entry.target as HTMLElement;
          const id = element.dataset.flowStage;
          if (!id) continue;
          const rect = element.getBoundingClientRect();
          const width = (rect.width || element.offsetWidth) / rootPx;
          const height = (rect.height || element.offsetHeight) / rootPx;
          if (!width || !height) continue;
          const old = nextSizes[id];
          if (
            old &&
            Math.abs(old.width - width) < SIZE_EPSILON &&
            Math.abs(old.height - height) < SIZE_EPSILON
          ) {
            continue;
          }
          nextSizes[id] = { width, height };
          changed = true;
        }
        const allMeasured = stageIds.every((id) => nextSizes[id] !== undefined);
        const nextSettled = prev.settled || allMeasured;
        if (!changed && nextSettled === prev.settled) return prev;
        return { sizes: nextSizes, settled: nextSettled };
      });
    });
    for (const element of scroller.querySelectorAll<HTMLElement>("[data-flow-stage]")) {
      observer.observe(element);
    }
    return () => observer.disconnect();
  }, [scrollerRef, trackKey, activeDrawStageId]);

  return state;
}

/** 监测横向溢出与选中阶段是否在视野内，仅在真正需要导航或提示时展示控件条。 */
function useFlowViewport(
  scrollerRef: RefObject<HTMLDivElement | null>,
  selectedId: string,
  trackKey: string
) {
  const [viewport, setViewport] = useState({ overflow: false, selectedVisible: true });

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const check = () => {
      const overflow = scroller.scrollWidth - scroller.clientWidth > 2;
      let selectedVisible = true;
      if (overflow) {
        const target = scroller.querySelector<HTMLElement>(`[data-flow-stage="${selectedId}"]`);
        if (target) {
          const bounds = scroller.getBoundingClientRect();
          const rect = target.getBoundingClientRect();
          selectedVisible = rect.right > bounds.left + 12 && rect.left < bounds.right - 12;
        }
      }
      setViewport((prev) =>
        prev.overflow === overflow && prev.selectedVisible === selectedVisible
          ? prev
          : { overflow, selectedVisible }
      );
    };
    scroller.addEventListener("scroll", check, { passive: true });
    if (typeof ResizeObserver === "undefined") {
      return () => scroller.removeEventListener("scroll", check);
    }
    const observer = new ResizeObserver(check);
    observer.observe(scroller);
    for (const child of Array.from(scroller.children)) observer.observe(child);
    return () => {
      scroller.removeEventListener("scroll", check);
      observer.disconnect();
    };
  }, [scrollerRef, selectedId, trackKey]);

  return viewport;
}

/** 桌面端鼠标在空白区按下拖拽横向平移，不拦截触屏原生惯性滑动与内部按钮点击。 */
function useFlowPan(scrollerRef: RefObject<HTMLDivElement | null>) {
  const drag = useRef<{
    pointerId: number;
    startX: number;
    startScroll: number;
    active: boolean;
  } | null>(null);

  const end = ({ currentTarget: target, pointerId }: PointerEvent<HTMLDivElement>) => {
    if (!drag.current || drag.current.pointerId !== pointerId) return;
    if (drag.current.active) {
      target.removeAttribute("data-panning");
      if (target.hasPointerCapture?.(pointerId)) target.releasePointerCapture(pointerId);
    }
    drag.current = null;
  };

  return {
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
      if (event.pointerType !== "mouse" || event.button !== 0) return;
      const target = event.target as Element;
      if (target.closest(INTERACTIVE_SELECTOR)) return;
      const scroller = scrollerRef.current;
      if (!scroller || scroller.scrollWidth - scroller.clientWidth <= 2) return;
      drag.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startScroll: scroller.scrollLeft,
        active: false,
      };
    },
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      const current = drag.current;
      if (!current || current.pointerId !== event.pointerId) return;
      // 越过横向阈值之前还没捕获鼠标，可能已经在图外松开了主键。
      if ((event.buttons & 1) === 0) return end(event);
      const delta = event.clientX - current.startX;
      if (!current.active) {
        if (Math.abs(delta) < DRAG_THRESHOLD) return;
        current.active = true;
        event.currentTarget.setAttribute("data-panning", "true");
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }
      event.currentTarget.scrollLeft = current.startScroll - delta;
    },
    onPointerUp: end,
    onPointerCancel: end,
    onLostPointerCapture: end,
  };
}

function FlowStageStatus({ status }: { status: CEETournamentStageView["status"] }) {
  const inner =
    status === "running" ? (
      <span className="flex shrink-0 items-center gap-1.5 text-xs text-primary">
        <CEETournamentLiveDot />
        {TOURNAMENT_PHASE_TEXT.running}
      </span>
    ) : status === "finished" ? (
      <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
        <Check aria-hidden="true" className="size-3.5" />
        {TOURNAMENT_PHASE_TEXT.finished}
      </span>
    ) : (
      <span className="shrink-0 text-xs text-muted-foreground">
        {TOURNAMENT_PHASE_TEXT.upcoming}
      </span>
    );
  return (
    <AnimatePresence initial={false} mode="wait">
      <motion.span
        key={status}
        variants={fadeSwap}
        initial="initial"
        animate="animate"
        exit="exit"
        className="flex shrink-0 items-center"
      >
        {inner}
      </motion.span>
    </AnimatePresence>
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
    <motion.button
      type="button"
      {...headerTappable}
      aria-current={selected ? "true" : undefined}
      onClick={onSelect}
      className="flex w-0 min-w-full cursor-pointer flex-col gap-0.5 rounded-md px-1 py-0.5 text-left transition-colors hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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
          {card.progress && <FlowStageStatus status={card.progress.status} />}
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
    </motion.button>
  );
}

function FlowStageIntake({
  stage,
  pinned,
  onTogglePin,
}: {
  stage: CEETournamentStageView;
  pinned: string | null;
  onTogglePin: (id: string) => void;
}) {
  const { view, entrants, own } = useCEETournamentScope();
  const waiting = useMemo(() => flowWaitingEntrants(stage), [stage]);
  const intake = useMemo(() => flowIntakeSummary(stage, view.stages), [stage, view.stages]);
  const hasContent = waiting.length > 0 || intake.length > 0;
  return (
    <AnimatePresence initial={false}>
      {hasContent ? (
        <motion.div
          key={waiting.length ? "waiting" : "intake"}
          variants={fadeSwap}
          initial="initial"
          animate="animate"
          exit="exit"
          className="w-0 min-w-full"
        >
          {waiting.length ? (
            <div className="space-y-1.5 rounded-md border border-dashed bg-background/60 px-2.5 py-2">
              <p className="font-ui text-xs text-muted-foreground tabular-nums">
                已入围待排 · {waiting.length} {stage.unit === "team" ? "支队伍" : "人"}
              </p>
              <ul className="flex flex-wrap gap-1.5">
                <AnimatePresence initial={false}>
                  {waiting.map((id) => {
                    const active = pinned === id;
                    return (
                      <motion.li
                        key={id}
                        variants={listItem}
                        initial="initial"
                        animate="animate"
                        exit="exit"
                      >
                        <motion.button
                          type="button"
                          {...tappable}
                          data-entrant={id}
                          aria-pressed={active}
                          onClick={() => onTogglePin(id)}
                          className={cn(
                            "cursor-pointer rounded-sm border bg-card px-1.5 py-0.5 font-ui text-xs transition-colors hover:border-foreground/35 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                            own.has(id) && "border-primary/50 font-semibold text-primary",
                            active && "border-foreground/50 bg-foreground/10 font-semibold"
                          )}
                        >
                          {entrants.get(id)?.name ?? id}
                        </motion.button>
                      </motion.li>
                    );
                  })}
                </AnimatePresence>
              </ul>
            </div>
          ) : (
            <p className="rounded-md border border-dashed bg-background/40 px-2.5 py-1.5 font-ui text-xs text-muted-foreground tabular-nums">
              入围：{intake.join("、")}
            </p>
          )}
        </motion.div>
      ) : null}
    </AnimatePresence>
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
    <div className="flex min-w-50 flex-col gap-2 rounded-md border border-dashed bg-card/70 px-3 py-2.5 font-ui">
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
  columnGap,
  settled,
  reduced,
}: {
  width: number;
  height: number;
  links: readonly FlowLink[];
  own: ReadonlySet<string>;
  columnGap: number;
  settled: boolean;
  reduced: boolean | null;
}) {
  const drawing = reduced ? bracketAdvance.still : bracketAdvance.transition;
  const layoutMode = settled && !reduced ? "position" : false;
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
              <motion.path
                initial={false}
                animate={{ d: link.path }}
                transition={drawing}
                className="cee-link"
              />
              <motion.path
                initial={false}
                animate={{ d: arrow }}
                transition={drawing}
                className="cee-link cee-flow-arrow"
              />
              <motion.path
                data-entrants={entrantsAttr}
                initial={false}
                animate={{
                  ...(link.passed ? bracketAdvance.passed : bracketAdvance.waiting),
                  d: link.path,
                }}
                transition={drawing}
                className={cn("cee-link-passed", hasOwn && "text-primary")}
              />
              <motion.path
                data-entrants={entrantsAttr}
                initial={false}
                animate={{
                  ...(link.passed ? bracketAdvance.passed : bracketAdvance.waiting),
                  d: arrow,
                }}
                transition={drawing}
                className={cn("cee-flow-arrow", hasOwn ? "text-primary" : "cee-link-passed")}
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
          <motion.div
            key={link.key}
            layout={layoutMode}
            transition={playerRelayout}
            data-entrants={entrantsAttr}
            className={cn(
              "cee-flow-pill pointer-events-none absolute flex -translate-y-full items-center gap-1 rounded-sm border bg-background/95 px-1.5 py-0.5 font-ui text-xs text-muted-foreground tabular-nums",
              link.passed && "border-foreground/25 text-foreground/85",
              link.passed && hasOwn && "border-primary/40 text-primary"
            )}
            style={{
              left: rem(link.label.x + 0.5),
              top: rem(link.label.y - 0.25),
              maxWidth: rem(columnGap - 0.5),
            }}
          >
            <span className="truncate">{ranksText(link.ranks)}</span>
            {link.headStart > 0 ? (
              <span className="shrink-0 text-foreground/75">· 带 {link.headStart} 分</span>
            ) : null}
          </motion.div>
        );
      })}
    </>
  );
}

function FlowControls({
  track,
  selectedId,
  overflow,
  selectedVisible,
  pinnedName,
  onSelectStage,
  onLocate,
  onClearPin,
}: {
  track: readonly CEETournamentStageView[];
  selectedId: string;
  overflow: boolean;
  selectedVisible: boolean;
  pinnedName: string | null;
  onSelectStage: (stageId: string) => void;
  onLocate: () => void;
  onClearPin: () => void;
}) {
  const index = Math.max(
    0,
    track.findIndex(({ id }) => id === selectedId)
  );
  const current = track[index];
  const prev = index > 0 ? track[index - 1] : undefined;
  const next = index < track.length - 1 ? track[index + 1] : undefined;
  return (
    <motion.div
      variants={fadeSwap}
      initial="initial"
      animate="animate"
      exit="exit"
      role="toolbar"
      aria-label="流程图导航"
      className="flex flex-wrap items-center gap-2 font-ui"
    >
      {current ? (
        <span className="min-w-0 truncate text-xs text-muted-foreground tabular-nums">
          {index + 1} / {track.length} · {current.name}
        </span>
      ) : null}
      <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
        {pinnedName ? (
          <Button variant="ghost" size="sm" onClick={onClearPin}>
            <X aria-hidden="true" />
            清除高亮 · {pinnedName}
          </Button>
        ) : null}
        {overflow && !selectedVisible ? (
          <Button variant="ghost" size="sm" onClick={onLocate}>
            <LocateFixed aria-hidden="true" />
            回到当前
          </Button>
        ) : null}
        <Button
          variant="outline"
          size="sm"
          disabled={!prev}
          onClick={() => prev && onSelectStage(prev.id)}
        >
          <ChevronLeft aria-hidden="true" />
          上一阶段
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={!next}
          onClick={() => next && onSelectStage(next.id)}
        >
          下一阶段
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
    </motion.div>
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
  const { own, entrants } = useCEETournamentScope();
  const wide = useMinWidth("sm");
  const reduced = useReducedMotion();
  const [scrollerRef, ref] = useScrollFade<HTMLDivElement>("x");
  const [pinned, setPinned] = useState<string | null>(null);
  const spotlight = useCEEEntrantSpotlight<HTMLDivElement>({ rootRef: scrollerRef, pinned });
  const pan = useFlowPan(scrollerRef);
  const placed = useRef(false);

  const trackKey = track.map(({ id }) => id).join(",");
  const { sizes: measured, settled } = useFlowMeasure(scrollerRef, trackKey, activeDrawStageId);
  const { overflow, selectedVisible } = useFlowViewport(scrollerRef, selectedId, trackKey);
  const metrics = wide ? FLOW_METRICS_WIDE : FLOW_METRICS_NARROW;

  const scrollToSelected = useCallback(
    (smooth = true) => {
      const scroller = scrollerRef.current;
      const target = scroller?.querySelector<HTMLElement>(`[data-flow-stage="${selectedId}"]`);
      if (!scroller || !target) return;
      scrollStageHorizontally(scroller, target, { wide, smooth: smooth && !reduced });
    },
    [scrollerRef, selectedId, wide, reduced]
  );

  useEffect(() => {
    scrollToSelected(placed.current);
    placed.current = true;
  }, [scrollToSelected]);

  const cardById = useMemo(() => new Map(cards.map((card) => [card.id, card])), [cards]);
  const stageById = useMemo(() => new Map(track.map((stage) => [stage.id, stage])), [track]);
  const layout = useMemo(
    () =>
      layoutFlow(track, {
        ...metrics,
        sizeOf: (stageId) => {
          const stage = stageById.get(stageId)!;
          const size = measured[stageId] ?? flowStageEstimate(stage, activeDrawStageId);
          return {
            ...size,
            exitY: computeExitY(stage, size.height, track),
          };
        },
      }),
    [track, stageById, measured, activeDrawStageId, metrics]
  );

  const handleTogglePin = useCallback(
    (id: string) => setPinned((prev) => (prev === id ? null : id)),
    []
  );
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && pinned !== null) {
      event.stopPropagation();
      setPinned(null);
    }
  };
  const showControls = overflow || !wide || pinned !== null;
  const pinnedName = pinned ? (entrants.get(pinned)?.name ?? pinned) : null;
  const layoutMode = settled && !reduced ? "position" : false;

  return (
    <div className="space-y-2.5" onKeyDown={handleKeyDown}>
      <AnimatePresence initial={false}>
        {showControls ? (
          <FlowControls
            key="controls"
            track={track}
            selectedId={selectedId}
            overflow={overflow}
            selectedVisible={selectedVisible}
            pinnedName={pinnedName}
            onSelectStage={onSelectStage}
            onLocate={scrollToSelected}
            onClearPin={() => setPinned(null)}
          />
        ) : null}
      </AnimatePresence>
      <div
        ref={ref}
        role="region"
        aria-label="完整对阵流程图"
        tabIndex={0}
        {...pan}
        className={cn(
          "scrollbar-hidden scroll-fade-x pb-3 pt-1",
          !wide && "cee-flow-narrow",
          overflow && wide && "cee-flow-pan"
        )}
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
            columnGap={metrics.columnGap}
            settled={settled}
            reduced={reduced}
          />
          {layout.stages.map(({ stageId, x, y }) => {
            const stage = stageById.get(stageId);
            const card = cardById.get(stageId);
            if (!stage || !card) return null;
            const selected = stageId === selectedId;
            return (
              <motion.div
                key={stageId}
                layout={layoutMode}
                transition={playerRelayout}
                data-flow-stage={stageId}
                data-current={selected ? "" : undefined}
                className={cn(
                  "cee-flow-stage absolute flex w-max flex-col gap-3 rounded-lg border px-3 py-3 transition-colors",
                  selected ? "border-primary/65 bg-primary/[0.04]" : "border-border/75 bg-muted/20"
                )}
                style={{ left: rem(x), top: rem(y) }}
              >
                <PresenceBoundary>
                  <FlowStageHeader
                    stage={stage}
                    card={card}
                    selected={selected}
                    onSelect={() => onSelectStage(stageId)}
                  />
                  <FlowStageIntake stage={stage} pinned={pinned} onTogglePin={handleTogglePin} />
                  <FlowStageContent stage={stage} drawingHere={stageId === activeDrawStageId} />
                  <AnimatePresence initial={false}>
                    {card.progress?.champion ? (
                      <motion.p
                        key="champion"
                        variants={fadeSwap}
                        initial="initial"
                        animate="animate"
                        exit="exit"
                        className="flex w-0 min-w-full items-center gap-1.5 border-t border-dashed pt-2 font-ui text-sm font-semibold"
                      >
                        <motion.span {...receiptMark} className="flex shrink-0">
                          <Trophy aria-hidden="true" className="size-4 text-primary" />
                        </motion.span>
                        <span className="sr-only">冠军</span>
                        <span className="min-w-0 truncate">{card.progress.champion}</span>
                      </motion.p>
                    ) : null}
                  </AnimatePresence>
                  {card.exhibitions.length ? (
                    <div className="flex w-0 min-w-full flex-wrap justify-end gap-2">
                      {card.exhibitions.map((match) => (
                        <CEETournamentExhibitionTag
                          key={match.id}
                          match={match}
                          className="rounded-md"
                        />
                      ))}
                    </div>
                  ) : null}
                </PresenceBoundary>
              </motion.div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
