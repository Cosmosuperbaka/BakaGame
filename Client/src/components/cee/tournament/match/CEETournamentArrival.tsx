import { AnimatePresence, motion } from "framer-motion";
import { Check, CircleCheck, WifiOff } from "lucide-react";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { useMinuteClock } from "@/hooks/UseMinuteClock";
import { bakaClientType } from "@/lib/BakaChannel";
import { statusGlyphSwap } from "@/lib/motion/NamedMoves";
import { tournamentPath } from "@/lib/tournament/Labels";
import { noShowText, openingWait, overdueText } from "@/lib/tournament/Live";
import { cn } from "@/lib/Utils";

const arrivalText = (present: number, size: number): string => {
  if (!size) return "还没有队员";
  if (!present) return "还没到场";
  return present === size ? "已到场" : `到了 ${present} / ${size} 人`;
};
/** 到场没有：到了打勾，没到写出来；一队只到了一部分写到了几人。`brief` 时到场的只留勾。 */
export function CEETournamentArrivalMark({
  present,
  size,
  brief = false,
}: {
  present: number;
  size: number;
  brief?: boolean;
}) {
  const here = size > 0 && present === size;
  const text = arrivalText(present, size);
  return (
    <AnimatePresence initial={false} mode="popLayout">
      <motion.span
        key={text}
        variants={statusGlyphSwap}
        initial="initial"
        animate="animate"
        exit="exit"
        className={cn(
          "inline-flex shrink-0 items-center gap-1 whitespace-nowrap",
          here ? "text-success" : "text-muted-foreground"
        )}
      >
        {here ? <Check aria-hidden="true" className="size-3.5" /> : null}
        <span className={cn(here && brief && "sr-only")}>{text}</span>
      </motion.span>
    </AnimatePresence>
  );
}

/** 去哪里找裁判。离开这一页就不算到场了：能另开一页的给链接，移动端只有这一页，写字就好。 */
function RefereesListed({ tournamentId }: Pick<CEETournamentMatchView, "tournamentId">) {
  if (bakaClientType() === "mobile") return "本届裁判的名字在赛事主页。";
  return (
    <>
      本届裁判的名字在
      <a
        href={tournamentPath(tournamentId, "home")}
        target="_blank"
        rel="noreferrer"
        className="text-primary underline underline-offset-2"
      >
        赛事主页
      </a>
      。
    </>
  );
}

/** 选手开打前先看这一条：自己到场没有、还在等谁，以及对手一直不来会怎样。 */
export function CEETournamentArrival({
  match,
  lost,
}: {
  match: CEETournamentMatchView;
  lost: boolean;
}) {
  const { text, next } = openingWait(match);
  const practice = Boolean(match.practice);
  const noShow = practice ? null : noShowText(match);
  const ownSeat = match.seats.find((seat) => seat.id === match.seatId);
  const now = useMinuteClock();
  const overdue = practice ? null : overdueText(match, now);
  const Icon = lost ? WifiOff : CircleCheck;
  return (
    <section
      aria-label="我到场了吗"
      className={cn(
        "space-y-1 rounded-md border px-4 py-3",
        lost ? "border-warning/40 bg-warning/10" : "border-success/40 bg-success/10"
      )}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Icon
            aria-hidden="true"
            className={cn("size-5 shrink-0", lost ? "text-warning" : "text-success")}
          />
          {lost ? "断线了，现在不算到场" : "你已到场"}
        </h2>
        {overdue ? <p className="text-sm tabular-nums">{overdue}</p> : null}
      </div>
      {ownSeat?.original ? (
        <p className="text-sm text-muted-foreground">本场替 {ownSeat.original.label} 出场。</p>
      ) : null}
      <p role="status" className="text-sm">
        {lost ? "正在重连，连上就自动到场。" : `${[text, next].filter(Boolean).join("，")}。`}
      </p>
      {noShow && !lost ? (
        <p className="text-sm text-muted-foreground">
          {noShow}
          {match.refereesListed ? <RefereesListed tournamentId={match.tournamentId} /> : null}
        </p>
      ) : null}
    </section>
  );
}
