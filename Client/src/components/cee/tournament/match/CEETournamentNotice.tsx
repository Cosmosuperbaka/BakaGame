import { AnimatePresence, motion } from "framer-motion";
import { CircleAlert, Hourglass, Trophy } from "lucide-react";
import { useSecondsLeft } from "@/hooks/UseSecondsLeft";
import { readoutSwap, readoutTick } from "@/lib/motion/NamedMoves";
import { spokenText, type LiveNotice, type LiveText } from "@/lib/tournament/Live";
import { formatTournamentClock } from "@/lib/tournament/Time";
import { cn } from "@/lib/Utils";
import "../CEETournamentLive.css";

const TONE = {
  info: { icon: Hourglass, className: "text-foreground" },
  warning: { icon: CircleAlert, className: "text-warning" },
  success: { icon: Trophy, className: "text-foreground" },
} as const;

/** 离开赛还早时只写时刻，最后一小时才读秒。 */
const COUNTDOWN_SECONDS = 3600;

/** 读秒不放进播报区：逐秒变化会反复打断读屏。 */
function Countdown({ label, at }: { label: string; at: number }) {
  const seconds = useSecondsLeft(at);
  if (seconds > COUNTDOWN_SECONDS) return null;
  return (
    <span role="timer" className="flex shrink-0 items-baseline text-foreground tabular-nums">
      <motion.span
        key={seconds}
        initial={readoutTick.initial}
        animate={readoutTick.animate}
        transition={readoutTick.transition}
        className="whitespace-pre"
      >
        {seconds < 60 ? `${seconds} 秒` : `${formatTournamentClock(seconds)} `}
      </motion.span>
      后{label}
    </span>
  );
}

/**
 * 每一方的结果是一个整体，不从中间折开；窄屏一方一行。后面还接着话时，逗号跟在最后一段里，
 * 换行时不会把它带到行首。
 */
function Told({ text, more = false }: { text: LiveText; more?: boolean }) {
  if (typeof text === "string") return more ? `${text}，` : text;
  const { lead, sides } = text;
  return (
    <span className="cee-told">
      {lead}
      <span>
        {sides.map((side, index) => (
          <span key={side}>
            {side}
            {more || index < sides.length - 1 ? "，" : null}
          </span>
        ))}
      </span>
    </span>
  );
}

/** 前半句是刚发生的事，后半句是接下来在等什么；哪一半换了，就原地翻哪一半。 */
export function CEETournamentNotice({
  notice,
  className,
}: {
  notice: LiveNotice;
  className?: string;
}) {
  const { icon: Icon, className: tone } = TONE[notice.tone];
  return (
    <AnimatePresence initial={false} mode="popLayout">
      <motion.div
        key={spokenText(notice.text)}
        variants={readoutSwap}
        initial="initial"
        animate="animate"
        exit="exit"
        className={cn(
          "flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-3 text-center",
          className
        )}
      >
        <p role="status" className={cn("flex min-w-0 items-center gap-2 break-words", tone)}>
          <Icon aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0">
            <Told text={notice.text} more={notice.next !== null} />
            <AnimatePresence initial={false} mode="popLayout">
              {notice.next ? (
                <motion.span
                  key={spokenText(notice.next)}
                  variants={readoutSwap}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  className={cn(
                    "inline-block",
                    notice.tone !== "warning" && "text-muted-foreground"
                  )}
                >
                  <Told text={notice.next} />
                </motion.span>
              ) : null}
            </AnimatePresence>
          </span>
        </p>
        {notice.countdown ? <Countdown {...notice.countdown} /> : null}
      </motion.div>
    </AnimatePresence>
  );
}
