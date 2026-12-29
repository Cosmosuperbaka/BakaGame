import { motion } from "framer-motion";
import { WifiOff } from "lucide-react";
import { Fragment, type CSSProperties } from "react";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { Badge } from "@/components/ui/Badge";
import { playerRelayout } from "@/lib/motion/Choreography";
import { rankCut, type LiveSide } from "@/lib/tournament/Live";
import { formatSeatMember } from "@/lib/tournament/Substitutions";
import { cn } from "@/lib/Utils";
import { CEETournamentSideProgress } from "./CEETournamentSideProgress";

const soloSubOf = (members: LiveSide["members"]): string | null =>
  members.length === 1 && members[0]!.original ? members[0]!.label : null;

function Row({
  match,
  side,
  brief,
  opening,
  showScore,
}: {
  match: CEETournamentMatchView;
  side: LiveSide;
  brief: boolean;
  opening: boolean;
  showScore: boolean;
}) {
  const { rank, name, own, won, matchPoint, extra, score, hits, members, absent } = side;
  const memberList = members.map((member) => formatSeatMember(member, name)).join("、");
  const soloSub = brief ? soloSubOf(members) : null;
  const note = opening ? memberList : `${memberList ? `${memberList} · ` : ""}猜中 ${hits} 题`;
  return (
    <motion.li
      layout="position"
      transition={playerRelayout}
      className={cn("cee-rank relative px-4 py-1.5", side.benched && "opacity-60")}
    >
      {own ? (
        <span aria-hidden="true" className="absolute inset-y-1 left-0 w-0.5 bg-primary" />
      ) : null}
      <span className="font-serif text-lg font-semibold text-muted-foreground tabular-nums">
        {opening ? null : rank}
      </span>
      <span className="min-w-0">
        <span className="flex min-w-0 items-center gap-1.5">
          <span
            className={cn(
              "cee-rank-name min-w-0 font-serif font-semibold",
              brief ? "truncate" : "break-words",
              won === false && "text-muted-foreground"
            )}
          >
            {name}
          </span>
          {soloSub ? (
            <span className="shrink-0 text-xs text-muted-foreground">替 {soloSub}</span>
          ) : null}
          {brief && absent.length ? (
            <span className="shrink-0 text-warning">
              <WifiOff aria-hidden="true" className="cee-rank-absent" />
              <span className="sr-only">{absent.join("、")} 不在场</span>
            </span>
          ) : null}
          {matchPoint && won === null ? (
            <Badge variant="restricted" size="xs">
              赛点
            </Badge>
          ) : null}
        </span>
        {!brief && note ? (
          <span className="cee-rank-note block truncate text-xs text-muted-foreground tabular-nums">
            {note}
          </span>
        ) : null}
      </span>
      <CEETournamentSideProgress match={match} side={side} brief={brief} />
      <span className="flex flex-col items-end">
        {showScore ? (
          <>
            <span
              className={cn(
                "cee-rank-score font-serif font-semibold tabular-nums",
                won === false && "text-muted-foreground"
              )}
            >
              <AnimatedNumber value={score} gain="before" />
            </span>
            {extra !== null ? (
              <span className="font-ui text-xs text-muted-foreground tabular-nums">
                加赛 {extra}
              </span>
            ) : null}
          </>
        ) : null}
      </span>
    </motion.li>
  );
}

/** 直播画面一屏放得下几方的整行，再多就压成一行一方。 */
const CROWDED = 5;

/** 混战的比分：一方一行按名次排，名次变了就换位置；名次线画在胜出的最后一名下面。 */
export function CEETournamentRankBoard({
  match,
  sides,
  screen,
}: {
  match: CEETournamentMatchView;
  sides: LiveSide[];
  /** 直播画面不滚动，人多了每方只排一行。 */
  screen: boolean;
}) {
  const opening = !match.question && !match.result;
  const showScore = !opening || sides.some((side) => side.score !== 0);
  const cut = rankCut(sides, match);
  const crowded = screen && sides.length > CROWDED;
  return (
    <ol
      className="cee-ranks py-1"
      data-opening={opening || undefined}
      data-crowded={crowded || undefined}
      style={{ "--cee-rank-count": sides.length } as CSSProperties}
    >
      {sides.map((side, index) => (
        <Fragment key={side.entrantId}>
          <Row match={match} side={side} brief={crowded} opening={opening} showScore={showScore} />
          {index + 1 === cut?.after ? (
            <li className="cee-cut px-4 font-ui text-xs text-muted-foreground tabular-nums">
              {cut.text}
            </li>
          ) : null}
        </Fragment>
      ))}
    </ol>
  );
}
