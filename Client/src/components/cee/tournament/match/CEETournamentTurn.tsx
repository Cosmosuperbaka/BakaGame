import { motion, useReducedMotion } from "framer-motion";
import { AlarmClock, Pause, Timer } from "lucide-react";
import type { CEETournamentEntrantView } from "@bakagame/shared";
import { useUrgentPulse } from "@/hooks/UseUrgentPulse";
import { readoutTick } from "@/lib/motion/NamedMoves";
import { cn } from "@/lib/Utils";
import { useCEETournamentTurnClock } from "./UseCEETournamentTurnClock";

/** 不到这么多秒就强调：换成闹钟、加粗、改说「只剩」，不只靠颜色。 */
const URGENT_SECONDS = 5;

/** 搜索框旁边常驻的一句：这一次还能想多久、是第几次。眼睛盯着输入框时也看得见。 */
export function CEETournamentTurn({
  own,
  maxAttempts,
}: {
  own: CEETournamentEntrantView;
  maxAttempts: number;
}) {
  const { deadlineAt, attempts, status } = own;
  const { seconds, running } = useCEETournamentTurnClock(own);
  const urgent = running && seconds !== null && seconds < URGENT_SECONDS;
  const pulse = useUrgentPulse<HTMLSpanElement>(
    urgent,
    useReducedMotion(),
    deadlineAt ?? undefined
  );
  const Icon = urgent ? AlarmClock : running || seconds === null ? Timer : Pause;
  const count =
    attempts === null
      ? null
      : status === "playing"
        ? `第 ${attempts + 1} / ${maxAttempts} 次`
        : `用了 ${attempts} / ${maxAttempts} 次`;
  return (
    <div
      role="group"
      aria-label="这一次作答"
      data-urgent={urgent || undefined}
      className={cn(
        "cee-turn flex shrink-0 items-center gap-2 rounded-md border px-3 font-ui text-sm whitespace-nowrap tabular-nums",
        urgent && "font-semibold text-destructive"
      )}
    >
      <span ref={pulse} aria-hidden="true" className="flex">
        <Icon className="size-4" />
      </span>
      {seconds === null ? null : (
        <span role="timer">
          {urgent ? "只剩" : "还剩"}
          <motion.span
            key={seconds}
            initial={readoutTick.initial}
            animate={readoutTick.animate}
            transition={readoutTick.transition}
            className="cee-turn-seconds inline-block text-center font-semibold"
          >
            {seconds}
          </motion.span>
          秒
        </span>
      )}
      {seconds !== null && count ? <span aria-hidden="true">·</span> : null}
      {count ? <span>{count}</span> : null}
    </div>
  );
}
