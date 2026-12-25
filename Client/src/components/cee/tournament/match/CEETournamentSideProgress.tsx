import { useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Check,
  CircleCheck,
  Hourglass,
  Pause,
  PenLine,
  WifiOff,
  X,
  type LucideIcon,
} from "lucide-react";
import type { CEETournamentEntrantStatus, CEETournamentMatchView } from "@bakagame/shared";
import { CountdownBadge } from "@/components/common/room/CountdownBadge";
import { Badge } from "@/components/ui/Badge";
import { fuseBurn, statusGlyphSwap } from "@/lib/motion/NamedMoves";
import { TOURNAMENT_ENTRANT_STATUS_TEXT } from "@/lib/tournament/Labels";
import type { LiveSide } from "@/lib/tournament/Live";
import { cn } from "@/lib/Utils";
import { serverNow } from "@/stores/UseServerClock";
import { CEEAttemptMeter } from "@/components/cee/CEEAttemptMeter";
import { CEETournamentArrivalMark } from "./CEETournamentArrival";
import { useCEETournamentTurnClock } from "./UseCEETournamentTurnClock";

/** 与限时徽章同一个分界。 */
const URGENT_SECONDS = 10;

const STATUS: Record<CEETournamentEntrantStatus, { icon: LucideIcon; className: string }> = {
  waiting: { icon: Hourglass, className: "text-muted-foreground" },
  playing: { icon: PenLine, className: "text-foreground" },
  done: { icon: Check, className: "text-muted-foreground" },
  solved: { icon: CircleCheck, className: "text-success" },
  missed: { icon: X, className: "text-muted-foreground" },
};

/** 每次作答的限时画成一条烧短的细线；减弱动效时只留旁边的读秒。 */
function Fuse({ deadlineAt, limit, own }: { deadlineAt: number; limit: number; own: boolean }) {
  const reducedMotion = useReducedMotion();
  const [left] = useState(() => Math.max(0, (deadlineAt - serverNow()) / 1000));
  if (reducedMotion) return null;
  return (
    <motion.span
      aria-hidden="true"
      data-own={own || undefined}
      className="cee-fuse origin-left"
      {...fuseBurn(left, limit)}
    />
  );
}

/** 这一次还能想多久；暂停或断线时停在冻结的那一刻，不再读秒。 */
function Deadline({ progress: { deadlineAt, remainingMs } }: Pick<LiveSide, "progress">) {
  if (deadlineAt !== null) return <CountdownBadge deadlineAt={deadlineAt} />;
  if (remainingMs === null) return null;
  const seconds = Math.ceil(remainingMs / 1000);
  return (
    <Badge variant="outline" className="font-mono tabular-nums">
      <Pause aria-hidden="true" className="size-3.5" />
      <span aria-hidden="true">{seconds}s</span>
      <span className="sr-only">停住了，还剩 {seconds} 秒</span>
    </Badge>
  );
}

/** 只留读数：第几次、还剩几秒，不画格子也不套边框。 */
function BriefMeter({ used, progress }: { used: number } & Pick<LiveSide, "progress">) {
  const { seconds, running } = useCEETournamentTurnClock(progress);
  const urgent = running && seconds !== null && seconds <= URGENT_SECONDS;
  return (
    <>
      <span>第 {used + 1} 次</span>
      {seconds === null ? null : (
        <span role="timer" className={cn("cee-rank-seconds", urgent && "text-destructive")}>
          {seconds} 秒
        </span>
      )}
    </>
  );
}

/** 答到哪一步：看得到次数时由次数条说明，看不到的只写状态。 */
function StatusMark({
  side: { progress, benched },
  brief,
}: {
  side: LiveSide;
  /** 只留图标，文字交给读屏。 */
  brief: boolean;
}) {
  const { status, attempts } = progress;
  const { icon: Icon, className } = STATUS[status];
  const text = benched
    ? "等加赛结果"
    : status === "solved" && attempts !== null
      ? `第 ${attempts} 次猜中`
      : TOURNAMENT_ENTRANT_STATUS_TEXT[status];
  return (
    <AnimatePresence initial={false} mode="popLayout">
      <motion.span
        key={text}
        variants={statusGlyphSwap}
        initial="initial"
        animate="animate"
        exit="exit"
        className={cn("inline-flex shrink-0 items-center gap-1 whitespace-nowrap", className)}
      >
        <Icon aria-hidden="true" className="size-3.5" />
        <span className={cn(brief && "sr-only")}>{text}</span>
      </motion.span>
    </AnimatePresence>
  );
}

/** 一方的本题进度：次数、限时与谁不在场；第一题之前写到场没有。看不到的几项服务端给空，这里就不出现。 */
export function CEETournamentSideProgress({
  match,
  side,
  brief = false,
  className,
}: {
  match: CEETournamentMatchView;
  side: LiveSide;
  /** 一方只有一行可用：只留读数与图标，谁不在场由那一行自己标。 */
  brief?: boolean;
  className?: string;
}) {
  const { progress, own, absent, benched } = side;
  const { status, attempts, deadlineAt } = progress;
  const { maxAttempts, timeLimit } = match.rules.settings;
  const guessing = match.question?.phase === "guessing";
  const opening = !match.question && !match.result;
  // 打完以后，最后一题没上场的（没进加赛、或直接裁定的）没有状态可说。
  const idle = match.result !== null && status === "waiting";
  const metered = guessing && !benched && status === "playing" && attempts !== null;
  const attempt = metered ? (
    brief ? (
      <BriefMeter used={attempts} progress={progress} />
    ) : (
      <CEEAttemptMeter used={attempts} allowance={maxAttempts} own={own} mirrored={false} />
    )
  ) : (
    <StatusMark side={side} brief={brief} />
  );
  return (
    <span
      data-status={status}
      className={cn(
        "cee-side relative flex flex-wrap items-center gap-x-3 gap-y-1 font-ui text-xs",
        className
      )}
    >
      {guessing && !brief && deadlineAt !== null ? (
        <Fuse key={deadlineAt} deadlineAt={deadlineAt} limit={timeLimit} own={own} />
      ) : null}
      {opening ? <CEETournamentArrivalMark present={side.present} size={side.size} /> : null}
      {opening || idle ? null : attempt}
      {guessing && !brief ? <Deadline progress={progress} /> : null}
      {absent.length && !brief ? (
        <span className="inline-flex min-w-0 items-center gap-1 text-warning">
          <WifiOff aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="truncate">{absent.join("、")} 不在场</span>
        </span>
      ) : null}
    </span>
  );
}
