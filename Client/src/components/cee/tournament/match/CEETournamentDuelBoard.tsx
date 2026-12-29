import type { CSSProperties } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Crown } from "lucide-react";
import type { CEETournamentMatchResult, CEETournamentMatchView } from "@bakagame/shared";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { Badge } from "@/components/ui/Badge";
import { fadeSwap, podiumRise, readoutSwap } from "@/lib/motion/NamedMoves";
import type { LiveSide } from "@/lib/tournament/Live";
import { duelGame } from "@/lib/tournament/Matchup";
import { formatSeatMember } from "@/lib/tournament/Substitutions";
import { cn } from "@/lib/Utils";
import { CEETournamentName } from "../CEETournamentName";
import { CEETournamentOvertime } from "../CEETournamentOvertime";
import { CEETournamentPips } from "../CEETournamentPips";
import { CEETournamentArrivalMark } from "./CEETournamentArrival";
import { CEETournamentSideProgress } from "./CEETournamentSideProgress";

/** 队伍里的人；第一题之前标出谁到场了。 */
function Members({ side, opening }: { side: LiveSide; opening: boolean }) {
  if (!side.members.length)
    return opening ? (
      <span className="cee-members flex justify-center text-xs">
        <CEETournamentArrivalMark present={side.present} size={side.size} />
      </span>
    ) : null;
  return (
    <span className="cee-members flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
      {side.members.map((member) => (
        <span
          key={member.id}
          className={cn(
            "flex items-center gap-1",
            opening && member.online && "text-foreground",
            member.original && "text-foreground/85"
          )}
        >
          <AnimatePresence initial={false} mode="wait">
            <motion.span
              key={`${member.id}:${member.original?.id ?? ""}`}
              variants={fadeSwap}
              initial="initial"
              animate="animate"
              exit="exit"
            >
              {formatSeatMember(member, side.name)}
            </motion.span>
          </AnimatePresence>
          {opening ? (
            <CEETournamentArrivalMark present={member.online ? 1 : 0} size={1} brief />
          ) : null}
        </span>
      ))}
    </span>
  );
}

const atMatchPoint = ({ matchPoint, won }: LiveSide) => matchPoint && won === null;

/** 一方：队名、成员，与「我方」「赛点」「获胜」这几个标记。 */
function Side({
  side,
  opening,
  marks,
}: {
  side: LiveSide;
  opening: boolean;
  /** 挂得多的一边挂了几枚标记：另一边空出同样高的地方，两边的队名才对得齐。 */
  marks: number;
}) {
  return (
    <div className="min-w-0 space-y-1.5 text-center">
      <h3
        className={cn(
          "cee-board-name flex items-center justify-center gap-2",
          side.won === false && "text-muted-foreground"
        )}
      >
        {side.won ? (
          <motion.span
            initial={podiumRise.name.initial}
            animate={podiumRise.name.animate}
            transition={podiumRise.transition}
            className="shrink-0 text-primary"
          >
            <Crown aria-hidden="true" className="size-6" />
            <span className="sr-only">获胜：</span>
          </motion.span>
        ) : null}
        <CEETournamentName inline name={side.name} />
      </h3>
      <Members side={side} opening={opening} />
      {marks ? (
        <span className="cee-marks" style={{ "--cee-marks": marks } as CSSProperties}>
          {side.own ? <Badge variant="active">我方</Badge> : null}
          {atMatchPoint(side) ? <Badge variant="restricted">赛点</Badge> : null}
        </span>
      ) : null}
    </div>
  );
}

/** 打完的各局比分，赢下的一边加重；打到加时的写总分，后面跟着决出胜负的加时比分。 */
function Games({ games }: Pick<CEETournamentMatchResult, "games">) {
  return (
    <ol className="cee-series flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-ui text-sm text-muted-foreground tabular-nums">
      {games.map(({ scores, extra }, index) => {
        const { totals, winner } = duelGame({ scores, extra });
        return (
          <li key={index} className="flex items-baseline gap-1.5">
            <span className="text-xs">第 {index + 1} 局</span>
            <span className={cn(winner === 0 && "font-semibold text-foreground")}>{totals[0]}</span>
            :
            <span className={cn(winner === 1 && "font-semibold text-foreground")}>{totals[1]}</span>
            {extra ? <CEETournamentOvertime scores={extra} className="text-xs" /> : null}
          </li>
        );
      })}
    </ol>
  );
}

/** 中间一栏：最大的字是这一局的总比分，打进加时的在下面写加时比分；打完的多局制写局数比，下面列各局。 */
function Score({ match, sides }: { match: CEETournamentMatchView; sides: LiveSide[] }) {
  const { board, result, question } = match;
  const [left, right] = sides as [LiveSide, LiveSide];
  const series = board.bestOf > 1;
  const final = result !== null && series;
  const overtime = !final && left.extra !== null;
  if (!question && !final)
    return (
      <p className="text-center font-serif text-4xl text-muted-foreground">
        {result ? "裁定" : "对"}
      </p>
    );
  const number = (side: LiveSide) => (
    <AnimatedNumber
      value={final ? side.wins : side.score + (side.extra ?? 0)}
      gain={final ? undefined : "above"}
      className={cn(side.won === false && "text-muted-foreground")}
    />
  );
  return (
    <div className="flex flex-col items-center gap-3">
      <AnimatePresence initial={false} mode="popLayout">
        <motion.p
          key={final ? "series" : `game-${board.game}`}
          variants={readoutSwap}
          initial="initial"
          animate="animate"
          exit="exit"
          className="cee-points flex items-center justify-center gap-4 font-serif font-semibold tabular-nums"
        >
          {number(left)}
          <span aria-hidden="true" className="cee-points-mark text-muted-foreground">
            :
          </span>
          <span className="sr-only">比</span>
          {number(right)}
        </motion.p>
      </AnimatePresence>
      {overtime ? (
        <CEETournamentOvertime scores={[left.extra, right.extra]} className="cee-series" />
      ) : null}
      {final ? (
        <Games games={result.games} />
      ) : series ? (
        <p className="cee-series flex items-center gap-3 font-ui text-sm text-muted-foreground tabular-nums">
          <CEETournamentPips name={left.name} wins={left.wins} bestOf={board.bestOf} />第{" "}
          {board.game} 局
          <CEETournamentPips name={right.name} wins={right.wins} bestOf={board.bestOf} />
        </p>
      ) : null}
    </div>
  );
}

/** 一对一的比分：两边队名，中间的比分是最大的字。 */
export function CEETournamentDuelBoard({
  match,
  sides,
}: {
  match: CEETournamentMatchView;
  sides: LiveSide[];
}) {
  const { question, result, board } = match;
  const opening = !question && !result;
  const final = result !== null && board.bestOf > 1;
  const marks = Math.max(...sides.map((side) => Number(side.own) + Number(atMatchPoint(side))));
  return (
    <div
      className="cee-duel"
      // 中间只有一个「对」或「裁定」，还没有比分。
      data-bare={(!question && !final) || undefined}
      data-final={final || undefined}
    >
      <Side side={sides[0]!} opening={opening} marks={marks} />
      <Score match={match} sides={sides} />
      <Side side={sides[1]!} opening={opening} marks={marks} />
    </div>
  );
}

/** 本题双方各自答到哪，各占比分板下面的一半。 */
export function CEETournamentDuelProgress({
  match,
  sides,
}: {
  match: CEETournamentMatchView;
  sides: LiveSide[];
}) {
  const half = "min-h-11 justify-center px-3 py-2";
  return (
    <div className="cee-progress">
      <CEETournamentSideProgress match={match} side={sides[0]!} className={half} />
      <p className="px-4 pt-2 text-center font-ui text-sm font-medium tabular-nums sm:pt-0">
        第 {match.question?.number} 题
      </p>
      <CEETournamentSideProgress match={match} side={sides[1]!} className={half} />
    </div>
  );
}
