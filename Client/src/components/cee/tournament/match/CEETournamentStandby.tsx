import { motion, useReducedMotion } from "framer-motion";
import { Pause, Timer } from "lucide-react";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { useUrgentPulse } from "@/hooks/UseUrgentPulse";
import { readoutTick } from "@/lib/motion/NamedMoves";
import { TOURNAMENT_ENTRANT_STATUS_TEXT } from "@/lib/tournament/Labels";
import { liveSides, type LiveSide } from "@/lib/tournament/Live";
import { cn } from "@/lib/Utils";
import { useCEETournamentTurnClock } from "./UseCEETournamentTurnClock";

/** 一行排几方：人越多排得越密，一屏总放得下。 */
const columnsFor = (count: number) => (count <= 4 ? 2 : count <= 9 ? 3 : 4);
/** 与比分板上的限时徽章同一个分界。 */
const URGENT_SECONDS = 10;

/** 一方：还剩多久最大，下面是第几次；不限时或已经答完的写状态。 */
function StandbySide({ side, maxAttempts }: { side: LiveSide; maxAttempts: number }) {
  const { name, progress } = side;
  const { status, attempts, deadlineAt } = progress;
  const { seconds, running } = useCEETournamentTurnClock(progress);
  const urgent = running && seconds !== null && seconds <= URGENT_SECONDS;
  const pulse = useUrgentPulse<HTMLSpanElement>(
    urgent,
    useReducedMotion(),
    deadlineAt ?? undefined
  );
  const Icon = running ? Timer : Pause;
  const playing = status === "playing";
  return (
    <li className="cee-standby-side">
      <span className="max-w-full truncate font-serif font-semibold">{name}</span>
      <span
        className={cn(
          "cee-standby-time flex items-center font-serif font-semibold tabular-nums",
          urgent && "text-destructive"
        )}
      >
        {playing && seconds !== null ? (
          <>
            <span ref={pulse} aria-hidden="true" className="cee-standby-icon flex">
              <Icon />
            </span>
            <span role="timer">
              <motion.span
                key={seconds}
                initial={readoutTick.initial}
                animate={readoutTick.animate}
                transition={readoutTick.transition}
                className="inline-block"
              >
                {seconds}
              </motion.span>
              <span className="cee-standby-unit"> 秒</span>
            </span>
          </>
        ) : (
          <span className="cee-standby-status">{TOURNAMENT_ENTRANT_STATUS_TEXT[status]}</span>
        )}
      </span>
      {playing && attempts !== null ? (
        <span className="text-muted-foreground tabular-nums">
          第 {attempts + 1} / {maxAttempts} 次
        </span>
      ) : null}
    </li>
  );
}

/** 直播画面里还没有作答可看时，把题号与各方的时间、次数放大，缩成小窗也读得清。 */
export function CEETournamentStandby({
  match,
  note,
}: {
  match: CEETournamentMatchView;
  note?: string;
}) {
  const sides = liveSides(match).filter(({ benched }) => !benched);
  return (
    <section aria-label="本题" className="cee-standby">
      <h2 className="cee-standby-number font-serif font-semibold tabular-nums">
        第 {match.question?.number} 题
      </h2>
      <ul
        className="cee-standby-sides"
        data-many={sides.length > 2 || undefined}
        style={{ gridTemplateColumns: `repeat(${columnsFor(sides.length)}, minmax(0, 1fr))` }}
      >
        {sides.map((side) => (
          <StandbySide
            key={side.entrantId}
            side={side}
            maxAttempts={match.rules.settings.maxAttempts}
          />
        ))}
      </ul>
      {note ? <p className="text-muted-foreground">{note}</p> : null}
    </section>
  );
}
