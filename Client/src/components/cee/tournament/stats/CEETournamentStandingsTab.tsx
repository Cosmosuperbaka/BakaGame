import { useMemo } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Medal } from "lucide-react";
import type { CEETournamentBoard, CEETournamentStanding } from "@bakagame/shared";
import { RankMark } from "@/components/common/RankMark";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useTabSearchParams } from "@/hooks/UseTabSearchParams";
import { playerRelayout } from "@/lib/motion/Choreography";
import { fadeSwap } from "@/lib/motion/NamedMoves";
import { rankText } from "@/lib/tournament/Labels";
import { boardPodium } from "@/lib/tournament/Podium";
import { reachOf } from "@/lib/tournament/Standings";
import { finalEntrants, finalOwnIds } from "@/lib/tournament/Substitutions";
import { cn } from "@/lib/Utils";
import { CEETournamentOwnMark } from "../CEETournamentOwnMark";
import { CEETournamentPodium } from "../CEETournamentPodium";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentEmpty } from "../CEETournamentShell";
import { CEETournamentSubstitutionList } from "../CEETournamentSubstitutionList";

const CELL = "cee-standing-cell shrink-0 text-right tabular-nums";
const UNIT = "text-xs font-normal text-muted-foreground";

/** 几胜几负，和领奖台上同一种写法；正在打的赛事里数字会跟着跳。 */
const Record = ({ row: { wins, losses } }: { row: CEETournamentStanding }) => (
  <span className={cn(CELL, "font-serif text-lg font-semibold")}>
    <AnimatedNumber value={wins} />
    <span className={UNIT}> 胜 </span>
    <AnimatedNumber value={losses} />
    <span className={UNIT}> 负</span>
  </span>
);

const Games = ({ row: { gameWins, gameLosses } }: { row: CEETournamentStanding }) => (
  <span className={cn(CELL, "text-sm text-muted-foreground max-sm:hidden")}>
    <AnimatedNumber value={gameWins} /> – <AnimatedNumber value={gameLosses} />
  </span>
);

function Rank({ row: { from, to, settled } }: { row: CEETournamentStanding }) {
  return (
    <span className="flex w-14 shrink-0 justify-center">
      {settled ? (
        <RankMark rank={from} />
      ) : (
        <span className="font-serif text-sm text-muted-foreground tabular-nums">
          {rankText(from, to)}
        </span>
      )}
    </span>
  );
}

/** 打到哪一轮；各人停在不同阶段时下面写是哪个阶段。 */
function Reach({ row, staged }: { row: CEETournamentStanding; staged: boolean }) {
  const { view } = useCEETournamentScope();
  const { round, stage } = reachOf(row, view.stages);
  return (
    <span className="cee-standing-reach shrink-0 text-sm max-sm:hidden">
      <span className="block truncate">{round ?? stage}</span>
      {round && staged ? (
        <span className="block truncate text-xs text-muted-foreground">{stage}</span>
      ) : null}
    </span>
  );
}

/** 一张榜。名次还没定的写成区间，打完一场就往里收；行随名次换位置。 */
function Board({ board, settled }: { board: CEETournamentBoard; settled: boolean }) {
  const { view, self, entrants, own } = useCEETournamentScope();
  const reduced = useReducedMotion();
  const displayEntrants = useMemo(() => finalEntrants(view, entrants), [view, entrants]);
  const displayOwn = useMemo(() => finalOwnIds(view, self, own), [view, self, own]);
  const replacedByPlayerId = useMemo(
    () =>
      new Map(
        view.players.flatMap((player) => (player.successor ? [[player.id, player] as const] : []))
      ),
    [view.players]
  );
  const staged = new Set(board.rows.map(({ stageId }) => stageId)).size > 1;
  const reached = staged || board.rows.some((row) => reachOf(row, view.stages).round !== null);
  const games = board.rows.some(({ gameWins, gameLosses }) => gameWins + gameLosses > 0);
  const memberNote = (entrantId: string): string | null => {
    const teamPlayers = view.players.filter((player) => player.teamId === entrantId);
    if (!teamPlayers.length) {
      const replaced = replacedByPlayerId.get(entrantId);
      return replaced ? `接替 ${replaced.label} 席位` : null;
    }
    return teamPlayers
      .map((player) =>
        player.successor ? `${player.successor.label}（接替 ${player.label}）` : player.label
      )
      .join("、");
  };
  return (
    <div className="font-ui">
      <div
        aria-hidden="true"
        className="flex items-center gap-3 border-b px-2 pb-2 text-xs text-muted-foreground"
      >
        <span className="w-14 shrink-0 text-center">名次</span>
        <span className="flex-1">{board.unit === "team" ? "队伍" : "选手"}</span>
        {reached ? (
          <span className="cee-standing-reach shrink-0 max-sm:hidden">
            {settled ? "止步" : "打到"}
          </span>
        ) : null}
        <span className={CELL}>胜负</span>
        {games ? <span className={cn(CELL, "max-sm:hidden")}>局分</span> : null}
      </div>
      <ol className="divide-y border-b">
        {board.rows.map((row) => {
          const entrant = displayEntrants.get(row.entrantId);
          const note = memberNote(row.entrantId);
          return (
            <motion.li
              key={row.entrantId}
              layout={reduced ? false : "position"}
              transition={playerRelayout}
              className="relative flex min-h-12 items-center gap-3 px-2 py-2"
            >
              {displayOwn.has(row.entrantId) ? <CEETournamentOwnMark /> : null}
              <Rank row={row} />
              <span className="min-w-0 flex-1">
                <AnimatePresence initial={false} mode="wait">
                  <motion.span
                    key={`${entrant?.name ?? ""}:${note ?? ""}`}
                    variants={fadeSwap}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                    className="block min-w-0"
                  >
                    <span className="block truncate font-serif text-base font-semibold">
                      {entrant?.name ?? "已离开"}
                    </span>
                    {note ? (
                      <span className="block truncate text-xs text-muted-foreground">{note}</span>
                    ) : null}
                  </motion.span>
                </AnimatePresence>
              </span>
              {reached ? <Reach row={row} staged={staged} /> : null}
              <Record row={row} />
              {games ? <Games row={row} /> : null}
            </motion.li>
          );
        })}
      </ol>
    </div>
  );
}

/** 成绩排名：决出冠军后上面是领奖台，下面是完整的榜；赛制图里互不相连的几条赛程各有一张。 */
export function CEETournamentStandingsTab() {
  const { view, self, entrants, own } = useCEETournamentScope();
  const displayEntrants = useMemo(() => finalEntrants(view, entrants), [view, entrants]);
  const displayOwn = useMemo(() => finalOwnIds(view, self, own), [view, self, own]);
  // 看的是哪一张写进地址，刷新与分享都停在原处。
  const [params, setParams] = useTabSearchParams();
  const index = Math.max(
    0,
    Math.min(Number(params.get("board") ?? 0) || 0, view.boards.length - 1)
  );
  const board = view.boards[index];
  if (!board?.rows.length)
    return <CEETournamentEmpty icon={Medal}>参赛名单还没定下来。</CEETournamentEmpty>;
  const settled = board.rows.every((row) => row.settled);
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {view.boards.length > 1 ? (
          <SegmentedControl
            aria-label="哪一条赛程的排名"
            value={String(index)}
            options={view.boards.map(({ title }, at) => ({ value: String(at), label: title }))}
            onValueChange={(value) => setParams({ board: value }, { replace: true })}
          />
        ) : null}
        {settled ? null : (
          <p className="font-ui text-sm text-muted-foreground">
            还在比赛，名次写的是最终可能落在第几名。
          </p>
        )}
      </div>
      <CEETournamentPodium key={index} steps={boardPodium(board, displayEntrants, displayOwn)} />
      <Board board={board} settled={settled} />
      <CEETournamentSubstitutionList title="替补与席位归属" />
    </div>
  );
}
