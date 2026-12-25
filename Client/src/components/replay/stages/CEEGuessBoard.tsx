import { useEffect, useRef } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Check } from "lucide-react";
import type { CEEFeedbackColumns } from "@/components/cee/CEEComparison";
import { CEEFeedbackTable } from "@/components/cee/CEEFeedbackTable";
import { CEEGuessNameList } from "@/components/cee/CEEGuessNameList";
import { CEEMarks } from "@/components/cee/CEEMarks";
import { indicatorSlide } from "@/lib/motion/Choreography";
import { receiptCard } from "@/lib/motion/NamedMoves";
import type { CEEReplayBoard, CEEReplayPick } from "@/lib/replay/CEEReplay";
import { cn } from "@/lib/Utils";

/** 一组出手：有反馈的进猜测表，旧记录里只有名字的列成清单。 */
export function CEEPicks({
  picks,
  columns,
  showRound,
  emptyText,
}: {
  picks: readonly CEEReplayPick[];
  /** 放行的列；缺省给完整反馈。 */
  columns?: CEEFeedbackColumns;
  showRound: boolean;
  emptyText: string;
}) {
  const guesses = picks.flatMap(({ guess }) => (guess ? [guess] : []));
  const nameless = picks.filter(({ guess }) => !guess);
  return (
    <>
      {guesses.length || !nameless.length ? (
        <CEEFeedbackTable
          guesses={guesses}
          columns={columns}
          showRound={showRound}
          emptyText={emptyText}
        />
      ) : null}
      {nameless.length ? <CEEGuessNameList guesses={nameless} /> : null}
    </>
  );
}

/**
 * 一个人（或一队）的猜测表。刚出手的那张左侧有一道标记，标记随出手的人在各张表之间滑动。
 * 揭晓之前猜中的那一次只说「猜中了」，不把角色摆出来。
 */
export function CEEGuessBoard({
  board,
  open,
  maxAttempts,
  columns,
  syncMode = false,
  markId,
}: {
  board: CEEReplayBoard;
  /** 猜中的那一次是否摆出来。 */
  open: boolean;
  maxAttempts: number | null;
  columns?: CEEFeedbackColumns;
  syncMode?: boolean;
  /** 同一屏里的几张表共用一个，标记才能在它们之间滑动。 */
  markId: string;
}) {
  const { active, name, attempts, marks } = board;
  const headRef = useRef<HTMLElement>(null);
  const reduceMotion = useReducedMotion();
  const moves = board.picks.length + marks.length;
  // 人多时各张表排不进一屏：谁刚出手就把谁的表带进视野。
  useEffect(() => {
    if (active)
      headRef.current?.scrollIntoView({
        block: "nearest",
        behavior: reduceMotion ? "auto" : "smooth",
      });
  }, [active, moves, reduceMotion]);

  const solvedAt = board.picks.findIndex(({ correct }) => correct);
  const solved = solvedAt >= 0;
  const visible = open ? board.picks : board.picks.filter(({ correct }) => !correct);
  return (
    <section aria-label={`${name} 的猜测`} className="min-w-0 space-y-2">
      <header
        ref={headRef}
        // 滚动时给表头下面留出最新一行的位置
        className="relative flex min-h-7 scroll-mt-4 scroll-mb-64 items-center gap-2 pl-3"
      >
        {active ? (
          <motion.span
            layoutId={markId}
            transition={indicatorSlide}
            aria-hidden="true"
            className="absolute inset-y-1 left-0 w-1 rounded-full bg-primary"
          />
        ) : null}
        <h3 className={cn("min-w-0 truncate font-semibold", active && "text-primary")}>{name}</h3>
        <CEEMarks marks={marks} name={name} />
        <span className="ml-auto shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
          {maxAttempts ? `${attempts}/${maxAttempts} 次` : `${attempts} 次`}
        </span>
      </header>
      <AnimatePresence initial={false}>
        {solved && !open ? (
          <motion.p
            key="solved"
            {...receiptCard}
            className="flex items-center justify-center gap-2 rounded-md border border-success/40 bg-success/10 px-4 py-3 text-sm text-success"
          >
            <Check className="size-4 shrink-0" aria-hidden="true" />第 {attempts}{" "}
            次猜中了，是谁等揭晓再看
          </motion.p>
        ) : null}
      </AnimatePresence>
      {solved && visible.length === 0 ? null : (
        <CEEPicks picks={visible} columns={columns} showRound={syncMode} emptyText="还没有出手" />
      )}
    </section>
  );
}
