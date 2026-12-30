import { Fragment, useState } from "react";
import { motion } from "framer-motion";
import { Swords } from "lucide-react";
import type { CEETournamentPurseRank, CEETournamentWalletView } from "@bakagame/shared";
import { RankMark } from "@/components/common/RankMark";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { Button } from "@/components/ui/Button";
import { playerRelayout } from "@/lib/motion/Choreography";
import { killSlash } from "@/lib/motion/NamedMoves";
import { cn } from "@/lib/Utils";
import { CEETournamentOwnMark } from "../CEETournamentOwnMark";
import { CEETournamentSection } from "../CEETournamentShell";
import { CEETournamentCoin } from "./CEETournamentCoin";
import "../CEETournament.css";

const SHOWN = 10;

/** 天天只捡钱、一注不押会有多少；排在它下面的就是被斩杀了。 */
const KillLine = ({ value }: { value: number }) => (
  <motion.li
    layout="position"
    transition={playerRelayout}
    className="flex items-center gap-2 border-b border-destructive/60 py-1.5 text-xs font-semibold text-destructive"
  >
    <Swords aria-hidden="true" className="size-3.5 shrink-0" />
    斩杀线
    <span className="ml-auto tabular-nums">{value}</span>
  </motion.li>
);

/** 财富榜：身家是余额加上押着的。榜上不带账号，本人那一行按名字与名次认。 */
export function CEETournamentPurseBoard({
  board,
  gamblers,
  killLine,
  wallet,
}: {
  /** 前若干名。 */
  board: readonly CEETournamentPurseRank[];
  /** 一共几个人参加。 */
  gamblers: number;
  killLine: number;
  wallet: CEETournamentWalletView | null;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? board : board.slice(0, SHOWN);
  // 同名并列无法区分。榜尾截断时，同一名次还可能有人没列出来。
  const cut = board.length < gamblers && board.at(-1)?.rank === wallet?.rank;
  const matches = board.filter(({ name, rank }) => name === wallet?.name && rank === wallet.rank);
  const own = !cut && matches.length === 1 ? board.indexOf(matches[0]!) : -1;
  // 线画在第一个比它少的人上面；一个都没有时，等整张榜都列出来了再画在最后。
  const fallen = shown.findIndex(({ worth }) => worth < killLine);
  return (
    <CEETournamentSection title="财富榜" hint="斩杀线是天天只捡钱、一注不押的积分">
      {board.length ? (
        <ol aria-label="财富榜" className="border-t font-ui">
          {shown.map(({ name, rank, worth, won, settled, coin }, index) => {
            const killed = worth < killLine;
            return (
              // 昵称可能重复，重复的再带上序号。
              <Fragment
                key={
                  shown.findIndex((row) => row.name === name) === index ? name : `${name} ${index}`
                }
              >
                {index === fallen ? <KillLine value={killLine} /> : null}
                <motion.li
                  layout="position"
                  transition={playerRelayout}
                  aria-current={index === own || undefined}
                  className={cn(
                    "relative flex items-center gap-3 border-b py-2",
                    killed && "text-muted-foreground"
                  )}
                >
                  {index === own ? (
                    <CEETournamentOwnMark className="cee-own-mark inset-y-2" />
                  ) : null}
                  {/* 刚开始大家一样多，满屏皇冠没有意义。 */}
                  <RankMark
                    rank={rank}
                    plain={board.filter((row) => row.rank === rank).length > 1}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate font-serif text-base font-semibold">{name}</span>
                      {coin ? <CEETournamentCoin coin={coin} className="size-4" /> : null}
                    </span>
                    {settled ? (
                      <span className="block text-xs text-muted-foreground tabular-nums">
                        {settled} 项中了 {won} 项
                      </span>
                    ) : null}
                  </span>
                  <span className="relative text-base font-semibold tabular-nums">
                    <AnimatedNumber value={worth} />
                    {killed ? (
                      <>
                        <motion.span {...killSlash} aria-hidden="true" className="cee-slash" />
                        <span className="sr-only">，已被斩杀</span>
                      </>
                    ) : null}
                  </span>
                </motion.li>
              </Fragment>
            );
          })}
          {fallen < 0 && shown.length === board.length ? <KillLine value={killLine} /> : null}
        </ol>
      ) : (
        <p className="text-sm text-muted-foreground">还没有人参加。</p>
      )}
      {board.length > shown.length ? (
        <Button variant="outline" size="sm" className="mt-3 w-full" onClick={() => setAll(true)}>
          {board.length < gamblers ? `显示前 ${board.length} 名` : `显示全部 ${gamblers} 人`}
        </Button>
      ) : null}
    </CEETournamentSection>
  );
}
