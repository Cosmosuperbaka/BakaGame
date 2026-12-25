import { useState } from "react";
import { motion } from "framer-motion";
import type { CEETournamentPurseRank, CEETournamentWalletView } from "@bakagame/shared";
import { RankMark } from "@/components/common/RankMark";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { Button } from "@/components/ui/Button";
import { playerRelayout } from "@/lib/motion/Choreography";
import { CEETournamentOwnMark } from "../CEETournamentOwnMark";
import { CEETournamentSection } from "../CEETournamentShell";
import "../CEETournament.css";

const SHOWN = 10;

/** 财富榜：身家是余额加上押着的。榜上不带账号，本人那一行按名字与名次认。 */
export function CEETournamentPurseBoard({
  board,
  gamblers,
  wallet,
}: {
  /** 前若干名。 */
  board: readonly CEETournamentPurseRank[];
  /** 一共几个人参加。 */
  gamblers: number;
  wallet: CEETournamentWalletView | null;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? board : board.slice(0, SHOWN);
  const own = board.findIndex(({ name, rank }) => name === wallet?.name && rank === wallet.rank);
  return (
    <CEETournamentSection title="财富榜">
      {board.length ? (
        <ol className="border-t font-ui">
          {shown.map(({ name, rank, worth, won, settled }, index) => (
            <motion.li
              // 昵称可能重复，重复的再带上序号。
              key={
                shown.findIndex((row) => row.name === name) === index ? name : `${name} ${index}`
              }
              layout="position"
              transition={playerRelayout}
              aria-current={index === own || undefined}
              className="relative flex items-center gap-3 border-b py-2"
            >
              {index === own ? <CEETournamentOwnMark className="cee-own-mark inset-y-2" /> : null}
              {/* 刚开始大家一样多，满屏皇冠没有意义。 */}
              <RankMark rank={rank} plain={board.filter((row) => row.rank === rank).length > 1} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-serif text-base font-semibold">{name}</span>
                {settled ? (
                  <span className="block text-xs text-muted-foreground tabular-nums">
                    {settled} 项中了 {won} 项
                  </span>
                ) : null}
              </span>
              <span className="text-base font-semibold tabular-nums">
                <AnimatedNumber value={worth} />
              </span>
            </motion.li>
          ))}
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
