import type { ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { PresenceBoundary } from "@/components/ui/PresenceBoundary";
import { fadeSwap } from "@/lib/motion/NamedMoves";
import type { DirectorGuessView } from "@/lib/tournament/CompactGuesses";
import type { LiveLoss } from "@/lib/tournament/Live";
import type { MatchName } from "@/lib/tournament/Locate";
import { CEETournamentAnswer } from "./CEETournamentAnswer";
import { CEETournamentCompactGuesses } from "./CEETournamentCompactGuesses";
import { CEETournamentGuesses } from "./CEETournamentGuesses";
import { CEETournamentMatchNotes } from "./CEETournamentMatchNotes";
import { CEETournamentScoreboard } from "./CEETournamentScoreboard";

/**
 * 看比赛的人看到的一场对局：比分、答案与各方的作答。主持与转播的人在比分下面多一块操作台，
 * 排在一切折叠的信息之前，不用滚动就按得到。混战的榜比较长，宽屏放到左边，其余在右边。
 */
export function CEETournamentBroadcast({
  match,
  name,
  desk,
  loss = null,
  replay = false,
  guessView = "classic",
}: {
  match: CEETournamentMatchView;
  name?: MatchName;
  desk?: ReactNode;
  loss?: LiveLoss | null;
  /** 放的是打完的对局，不是正在打的。 */
  replay?: boolean;
  /** 导播选择的猜测视角；原视角使用表格，按队伍/按个人使用竖排精简列。 */
  guessView?: DirectorGuessView;
}) {
  const notes = <CEETournamentMatchNotes match={match} staff={Boolean(desk)} replay={replay} />;
  const board = (
    <div className="space-y-2">
      <CEETournamentScoreboard
        match={match}
        name={name}
        size={desk ? "compact" : "page"}
        loss={loss}
        replay={replay}
      />
      {desk ? null : notes}
    </div>
  );
  const play = (
    <div className="min-w-0">
      {desk ? (
        <div className="space-y-2 pb-2">
          {desk}
          {notes}
        </div>
      ) : null}
      <CEETournamentAnswer match={match} showClosed={!desk && !replay && match.seatId === null} />
      <PresenceBoundary>
        <AnimatePresence initial={false} mode="wait">
          <motion.div
            key={
              guessView === "classic" || !match.question || match.question.hidden
                ? "classic"
                : guessView
            }
            variants={fadeSwap}
            initial="initial"
            animate="animate"
            exit="exit"
          >
            {guessView === "classic" || !match.question || match.question.hidden ? (
              <CEETournamentGuesses match={match} following={replay} />
            ) : (
              <CEETournamentCompactGuesses match={match} mode={guessView} />
            )}
          </motion.div>
        </AnimatePresence>
      </PresenceBoundary>
    </div>
  );
  if (match.entrants.length > 2)
    return (
      <div className="cee-brawl-stage">
        {board}
        {play}
      </div>
    );
  return (
    <div className="space-y-2">
      {board}
      {play}
    </div>
  );
}
