import {
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Check, ChevronRight, Lock, TriangleAlert, Trophy } from "lucide-react";
import type { CEETournamentMatchEntry } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { Hint } from "@/components/ui/Tooltip";
import { useMinWidth } from "@/hooks/UseMinWidth";
import { useOpenAtCurrent, useScrollFade } from "@/hooks/UseScrollFade";
import { listItem, playerRelayout } from "@/lib/motion/Choreography";
import { optionTappable, tappable } from "@/lib/motion/Feedback";
import { bracketAdvance, fadeSwap } from "@/lib/motion/NamedMoves";
import { layoutChart, type ChartLayout, type ChartLink } from "@/lib/tournament/Chart";
import {
  heatText,
  ranksText,
  stageFacts,
  TOURNAMENT_FORMAT_TEXT,
  TOURNAMENT_PHASE_TEXT,
} from "@/lib/tournament/Labels";
import { matchup } from "@/lib/tournament/Matchup";
import { openingCard, type StageCard } from "@/lib/tournament/StageCards";
import { cn } from "@/lib/Utils";
import { CEETournamentFormatGlyph } from "./CEETournamentFormatGlyph";
import { CEETournamentLiveDot } from "../CEETournamentMatchCard";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentSpecialMark } from "../CEETournamentSpecialMark";

// ==================== 赛制图 ====================
// 每个阶段一张卡，按谁先打从左往右连起来；同级的阶段（几个小组）上下并排。
// 主页与对阵图用来看，管理页的编辑器在同一张画布上改。长度一律用 rem，字号放大时整张图跟着放大。

const FULL = {
  cardWidth: 15,
  columnGap: 5.25,
  lead: 3,
  rowGap: 1.5,
  laneHeight: 1.25,
  portGap: 1.5,
};
/** 编辑时旁边还有设置面板，卡片收窄；右缘多一个接线的圆点，名次往后挪一截。 */
const EDITING = { ...FULL, cardWidth: 11.25, columnGap: 5.75, lead: 4.25 };
const COMPACT = {
  cardWidth: 10.5,
  columnGap: 4.75,
  lead: 2.75,
  rowGap: 0.75,
  laneHeight: 1,
  portGap: 1.25,
};
/** 手机上相邻两列一起放得进屏幕：最窄的 360 宽时正好占满正文。 */
const NARROW = { ...COMPACT, cardWidth: 6.8, columnGap: 3, lead: 2.5 };
const CARD_HEIGHT = { full: 7.75, compact: 3.25, narrow: 4.25 };
/** 挂在卡片下缘的一场表演赛。 */
const EXHIBITION_HEIGHT = 1.75;
/** 卡片上多写一条提醒。 */
const NOTE_HEIGHT = 1.125;
/** 画布右边多出的一点：最右一列的描边与投影不贴着滚动区的边裁掉。 */
const EDGE = 0.125;

/** 名次从连线出来的地方往后让多少；编辑时那里有接线的圆点。 */
const labelInset = (narrow: boolean, editing: boolean) => {
  if (editing) return 1.125;
  return narrow ? 0.125 : 0.5;
};
const metricsOf = (compact: boolean, narrow: boolean, editing: boolean) => {
  if (editing) return EDITING;
  if (narrow) return NARROW;
  return compact ? COMPACT : FULL;
};
/** 编辑时要改的与提醒逐条写在卡上：放得下一条，多一条就高出一行。 */
const cardHeight = (
  { problems, remarks }: Pick<StageCard, "problems" | "remarks">,
  compact: boolean,
  narrow: boolean
) => {
  if (narrow) return CARD_HEIGHT.narrow;
  if (compact) return CARD_HEIGHT.compact;
  return CARD_HEIGHT.full + Math.max(0, problems.length + remarks.length - 1) * NOTE_HEIGHT;
};

const rem = (value: number) => `${value}rem`;

/** 窄图的淡出收得很短，打开时左边也只让出这么多像素。 */
const NARROW_LEAD = 8;

export interface StageChartCanvasProps {
  cards: readonly StageCard[];
  compact?: boolean;
  /** 手机上的紧凑版：卡片再窄一截，两列一起放得进屏幕。 */
  narrow?: boolean;
  label: string;
  /** 打开时停在哪张卡；不给就按进度挑。 */
  current?: string;
  renderCard: (card: StageCard) => ReactNode;
  /** 编辑器用：点连线上的名次去改这条来源；给了它，卡片之间多让出一截接线的地方。 */
  onLink?: (link: ChartLink) => void;
  /** 编辑器用：正在改的那张卡，换了就滚过去看得见它。 */
  focused?: string;
  /** 压在图上的东西，编辑器正在拖的线画在这里。 */
  overlay?: ReactNode;
  className?: string;
}

/** 编辑时图比画布宽，上面多一行：右边还藏着几张卡，点一下滚过去。滚到头了这一行也留着，图不跳动。 */
function StagesAhead({ scrollerRef }: { scrollerRef: RefObject<HTMLElement | null> }) {
  const [ahead, setAhead] = useState<number | null>(null);
  const reduced = useReducedMotion();
  const hidden = () => {
    const scroller = scrollerRef.current;
    if (!scroller) return [];
    const edge = scroller.scrollLeft + scroller.clientWidth;
    return Array.from(scroller.querySelectorAll<HTMLElement>("[data-stage]"))
      .filter(({ offsetLeft, offsetWidth }) => offsetLeft + offsetWidth / 2 > edge)
      .sort((left, right) => left.offsetLeft - right.offsetLeft);
  };
  const count = useEffectEvent(() => {
    const scroller = scrollerRef.current;
    // 差一两像素的不算放不下。
    const wide = scroller !== null && scroller.scrollWidth - scroller.clientWidth > 2;
    setAhead(wide ? hidden().length : null);
  });
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    scroller.addEventListener("scroll", count, { passive: true });
    const observer = new ResizeObserver(count);
    observer.observe(scroller);
    for (const child of Array.from(scroller.children)) observer.observe(child);
    return () => {
      scroller.removeEventListener("scroll", count);
      observer.disconnect();
    };
  }, [scrollerRef]);
  if (ahead === null) return null;
  return (
    <div className="flex h-10 items-end justify-end">
      <AnimatePresence initial={false}>
        {ahead ? (
          <motion.div variants={fadeSwap} initial="initial" animate="animate" exit="exit">
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                hidden()[0]?.scrollIntoView({
                  block: "nearest",
                  inline: "center",
                  behavior: reduced ? "auto" : "smooth",
                })
              }
            >
              后面还有 {ahead} 个阶段
              <ChevronRight aria-hidden="true" />
            </Button>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

/** 画布：排好卡片，画出连线。阶段增减时卡片连着线滑到新位置，来源打完后它的连线画过去。 */
export function StageChartCanvas({
  cards,
  compact = false,
  narrow = false,
  label,
  current,
  renderCard,
  onLink,
  focused,
  overlay,
  className,
}: StageChartCanvasProps) {
  const [scrollerRef, ref] = useScrollFade<HTMLDivElement>("x");
  useOpenAtCurrent(scrollerRef, narrow ? NARROW_LEAD : undefined);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (!focused) return;
    scrollerRef.current?.querySelector(`[data-stage="${focused}"]`)?.scrollIntoView?.({
      block: "nearest",
      inline: "nearest",
      behavior: reduced ? "auto" : "smooth",
    });
  }, [scrollerRef, focused, reduced]);
  const metrics = metricsOf(compact, narrow, onLink !== undefined);
  const layout: ChartLayout = useMemo(() => {
    const known = new Map(cards.map((card) => [card.id, card]));
    return layoutChart(cards, (id) => known.get(id)!.layer, {
      ...metrics,
      heightOf: (id) => {
        const card = known.get(id)!;
        const exhibitions = compact ? 0 : card.exhibitions.length * EXHIBITION_HEIGHT;
        return cardHeight(card, compact, narrow) + exhibitions;
      },
    });
  }, [cards, compact, narrow, metrics]);
  const { cardWidth, columnGap } = metrics;
  const byId = new Map(cards.map((card) => [card.id, card]));
  const opening = current ?? openingCard(cards)?.id;
  // 减弱动效只管得到位移与缩放，线的画法要自己落到终态。
  const drawing = reduced ? bracketAdvance.still : bracketAdvance.transition;

  const canvas = (
    <div
      ref={ref}
      role="region"
      aria-label={label}
      tabIndex={0}
      className={cn("scrollbar-hidden scroll-fade-x py-1", narrow && "cee-chart-narrow", className)}
    >
      <div
        className="relative"
        style={{ width: rem(layout.width + EDGE), height: rem(layout.height) }}
      >
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          style={{ width: rem(layout.width), height: rem(layout.height) }}
          fill="none"
          stroke="currentColor"
          strokeWidth={0.0625}
        >
          <AnimatePresence initial={false}>
            {layout.links.map(({ key, from, path: d }) => {
              const passed = byId.get(from)?.progress?.status === "finished";
              return (
                <motion.g key={key} variants={fadeSwap} animate="animate" exit="exit">
                  <motion.path
                    initial={{ ...bracketAdvance.waiting, d }}
                    animate={{ ...bracketAdvance.passed, d }}
                    transition={drawing}
                    className="cee-link"
                  />
                  <motion.path
                    initial={{ ...bracketAdvance.waiting, d }}
                    animate={{ ...(passed ? bracketAdvance.passed : bracketAdvance.waiting), d }}
                    transition={drawing}
                    className="cee-link-passed"
                  />
                </motion.g>
              );
            })}
          </AnimatePresence>
        </svg>
        <AnimatePresence initial={false}>
          {layout.links.map((link) =>
            // 分组的去向就是下一张卡的名字，不必再写第几名。
            byId.get(link.from)?.format.kind === "split" ? null : (
              <motion.div
                key={link.key}
                layout="position"
                transition={playerRelayout}
                variants={fadeSwap}
                initial="initial"
                animate="animate"
                exit="exit"
                className="cee-link-ranks absolute flex font-ui text-xs text-muted-foreground tabular-nums"
                style={{
                  left: rem(link.label.x + labelInset(narrow, onLink !== undefined)),
                  top: rem(link.label.y - 1.125),
                  maxWidth: rem(columnGap),
                }}
              >
                {onLink ? (
                  <button
                    type="button"
                    className="min-w-0 cursor-pointer truncate transition-colors hover:text-foreground"
                    onClick={() => onLink(link)}
                  >
                    {ranksText(link.ranks)}
                  </button>
                ) : (
                  <span className="min-w-0 truncate">{ranksText(link.ranks)}</span>
                )}
              </motion.div>
            )
          )}
        </AnimatePresence>
        <ol>
          <AnimatePresence initial={false}>
            {layout.cards.map(({ stageId, x, y, height }) => {
              const card = byId.get(stageId);
              return card ? (
                <motion.li
                  key={stageId}
                  layout="position"
                  transition={playerRelayout}
                  variants={listItem}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  data-stage={stageId}
                  data-current={stageId === opening ? "" : undefined}
                  className="cee-stage absolute"
                  style={{ left: rem(x), top: rem(y), width: rem(cardWidth), height: rem(height) }}
                >
                  {renderCard(card)}
                </motion.li>
              ) : null;
            })}
          </AnimatePresence>
        </ol>
        {overlay}
      </div>
    </div>
  );
  if (!onLink) return canvas;
  return (
    <div>
      <StagesAhead scrollerRef={scrollerRef} />
      {canvas}
    </div>
  );
}

// ---------- 阶段卡 ----------

const sizeText = ({ entrants, unit }: StageCard) =>
  unit === "team" ? `${entrants} 支队伍` : `${entrants} 人`;

function StageStatus({
  card: { progress },
  compact,
  locked,
}: {
  card: StageCard;
  compact?: boolean;
  locked: boolean;
}) {
  if (locked)
    return (
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        <Lock aria-hidden="true" className="size-3.5" />
        <span className={cn(compact && "sr-only")}>已锁定</span>
      </span>
    );
  if (progress?.status === "running")
    return (
      <span className="flex items-center gap-1.5 text-xs text-primary">
        <CEETournamentLiveDot />
        <span className={cn(compact && "sr-only")}>{TOURNAMENT_PHASE_TEXT.running}</span>
      </span>
    );
  if (progress?.status === "finished")
    return (
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        <Check aria-hidden="true" className="size-3.5" />
        <span className={cn(compact && "sr-only")}>{TOURNAMENT_PHASE_TEXT.finished}</span>
      </span>
    );
  return null;
}

/** 最下面：编辑时逐条写要改什么、再是提醒；决出了冠军写冠军，没打完写进度，还没开打写有几场。 */
function StageFooter({ card: { matches, progress, problems, remarks } }: { card: StageCard }) {
  if (problems.length || remarks.length)
    return (
      <span className="flex flex-col gap-0.5 text-xs">
        {problems.map((problem) => (
          <span key={problem} className="truncate text-destructive">
            {problem}
          </span>
        ))}
        {/* 提醒不拦着保存：带三角、不描红边，和要改的分得开。 */}
        {remarks.map((remark) => (
          <span key={remark} className="flex items-center gap-1 text-warning">
            <TriangleAlert aria-label="提醒" className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate">{remark}</span>
          </span>
        ))}
      </span>
    );
  if (progress?.champion)
    return (
      <span className="flex items-center gap-1.5 text-sm font-semibold">
        <Trophy aria-hidden="true" className="size-4 shrink-0 text-primary" />
        <span className="sr-only">冠军</span>
        <span className="min-w-0 truncate">{progress.champion}</span>
      </span>
    );
  if (!matches) return null;
  if (!progress?.played)
    return <span className="text-xs text-muted-foreground tabular-nums">最多 {matches} 场</span>;
  const finished = progress.status === "finished";
  return (
    <span className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
      <span className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
        <motion.span
          className={cn(
            "block h-full origin-left rounded-full",
            finished ? "bg-foreground/55" : "bg-primary"
          )}
          initial={false}
          animate={{ scaleX: finished ? 1 : progress.played / matches }}
          transition={playerRelayout}
        />
      </span>
      {finished ? `${progress.played} 场` : `${progress.played} / ${matches} 场`}
    </span>
  );
}

/** 名字下面写怎么比、多少人；手机上卡片窄，分两行写。 */
function StageKind({
  card,
  compact,
  narrow,
}: {
  card: StageCard;
  compact: boolean;
  narrow: boolean;
}) {
  const { format, special } = card;
  const heat = "size" in format && format.size > 2 ? heatText(format.size) : null;
  const kind = TOURNAMENT_FORMAT_TEXT[format.kind];
  const crowd = [heat, sizeText(card)].filter(Boolean).join(" · ");
  return (
    <span className="w-full shrink-0 text-xs text-muted-foreground tabular-nums">
      <span className="flex gap-2">
        <span className="min-w-0 truncate">{narrow ? kind : `${kind} · ${crowd}`}</span>
        {special && (narrow || !compact) ? <CEETournamentSpecialMark room="fit" /> : null}
      </span>
      {narrow ? <span className="block truncate">{crowd}</span> : null}
    </span>
  );
}

export interface StageChartCardProps {
  card: StageCard;
  compact?: boolean;
  /** 手机上的紧凑版：怎么比、多少人分两行写。 */
  narrow?: boolean;
  /** 对阵图页正看着的、编辑器正在改的那个阶段。 */
  selected?: boolean;
  /** 编辑时已经排过对局或抽过签、不能再改赛制的。 */
  locked?: boolean;
  /** 编辑时直接参赛的名额还差多少。 */
  free?: string | null;
  /** 卡片窄，锁定、进行中与已结束只留图标。 */
  tight?: boolean;
  /** 窄屏列成一排排时高度随内容，不必和连线对齐。 */
  fluid?: boolean;
  className?: string;
  onSelect: (event: { currentTarget: EventTarget | null }) => void;
}

export function StageChartCard({
  card,
  compact = false,
  narrow = false,
  selected = false,
  locked = false,
  free = null,
  tight = compact,
  fluid = false,
  className,
  onSelect,
}: StageChartCardProps) {
  const { name, format, problems, special } = card;
  return (
    // 规则哪里不同挂在整张卡上：鼠标停上来、键盘走到这张卡都看得到。
    <Hint label={special && `另有规定。${special}`}>
      <motion.button
        type="button"
        {...optionTappable}
        aria-current={selected || undefined}
        onClick={onSelect}
        style={fluid ? undefined : { height: rem(cardHeight(card, compact, narrow)) }}
        className={cn(
          "flex w-full cursor-pointer flex-col rounded-md border bg-card text-left font-ui text-card-foreground shadow-sm transition-colors hover:border-primary/40",
          compact ? "justify-center gap-0.5" : "gap-1 py-3",
          narrow ? "px-2" : "px-3",
          problems.length > 0 && "border-destructive/40",
          selected && "border-primary bg-primary/5",
          className
        )}
      >
        <span className={cn("flex w-full shrink-0 items-center", narrow ? "gap-1" : "gap-2")}>
          {compact ? null : (
            <CEETournamentFormatGlyph kind={format.kind} className="text-muted-foreground" />
          )}
          <span
            className={cn(
              "min-w-0 truncate font-serif font-semibold",
              compact ? "text-sm" : "text-base"
            )}
          >
            {name}
          </span>
          {compact && !narrow && special ? <CEETournamentSpecialMark room="fit" /> : null}
          <span className="ml-auto flex shrink-0 items-center empty:hidden">
            <StageStatus card={card} compact={tight} locked={locked} />
          </span>
        </span>
        <StageKind card={card} compact={compact} narrow={narrow} />
        {compact ? null : (
          <>
            <span className="line-clamp-2 shrink-0 text-xs text-muted-foreground tabular-nums">
              {stageFacts(card).join(" · ")}
            </span>
            <span className="flex w-full flex-1 items-end gap-2">
              <span className="flex min-w-0 flex-1 flex-col">
                <StageFooter card={card} />
              </span>
              {free ? (
                <span className="shrink-0 text-xs font-semibold text-warning tabular-nums">
                  {free}
                </span>
              ) : null}
            </span>
          </>
        )}
      </motion.button>
    </Hint>
  );
}

/** 表演赛：小小一条挂在所属阶段卡片的右下角，不计入赛事成绩。 */
export function CEETournamentExhibitionTag({
  match,
  className,
}: {
  match: CEETournamentMatchEntry;
  className?: string;
}) {
  const { entrants, now, openMatch } = useCEETournamentScope();
  const { rows, status, caption } = matchup(match, entrants, now);
  const [left, right] = rows;
  const scored = left && right && rows.length === 2 && (left.verdict ?? left.score) !== null;
  return (
    <motion.button
      type="button"
      {...tappable}
      onClick={(event) => openMatch({ nodeId: null, matchId: match.id }, event)}
      className={cn(
        "flex h-7 max-w-full cursor-pointer items-center gap-2 border border-dashed bg-card px-2.5 font-ui text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground",
        className
      )}
    >
      {status === "live" ? <CEETournamentLiveDot /> : null}
      <span className="shrink-0">表演赛</span>
      {scored ? (
        <span className="min-w-0 truncate text-foreground">
          {left.name}{" "}
          <span className="font-serif text-sm font-semibold tabular-nums">
            {left.verdict ?? left.score} : {right.verdict ?? right.score}
          </span>{" "}
          {right.name}
        </span>
      ) : (
        // 放不下先省名字，什么时候打、开始了没有总写全。
        <span className="flex min-w-0 text-foreground">
          <span className="min-w-0 truncate">{rows.map(({ name }) => name).join(" 对 ")}</span>
          <span className="shrink-0 whitespace-pre"> · {caption}</span>
        </span>
      )}
    </motion.button>
  );
}

/** 给人看的赛制图；点一个阶段去看它的对阵。 */
export function CEETournamentStageChart({
  cards,
  compact = false,
  selected,
  onSelect,
}: {
  cards: readonly StageCard[];
  compact?: boolean;
  selected?: string;
  onSelect: (stageId: string, event: { currentTarget: EventTarget | null }) => void;
}) {
  const phone = !useMinWidth("sm");
  // 只有一列时放得下，不必收窄。
  const narrow = phone && compact && cards.some(({ layer }) => layer !== cards[0]!.layer);
  return (
    <StageChartCanvas
      cards={cards}
      compact={compact}
      narrow={narrow}
      label="赛制图"
      current={selected}
      renderCard={(card) => (
        <>
          <StageChartCard
            card={card}
            compact={compact}
            narrow={narrow}
            selected={card.id === selected}
            onSelect={(event) => onSelect(card.id, event)}
          />
          {compact
            ? null
            : card.exhibitions.map((match) => (
                <CEETournamentExhibitionTag
                  key={match.id}
                  match={match}
                  className="cee-hanging ml-auto mr-3"
                />
              ))}
        </>
      )}
    />
  );
}
