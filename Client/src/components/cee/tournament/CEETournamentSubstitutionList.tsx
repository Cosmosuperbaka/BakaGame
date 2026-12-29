import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Badge } from "@/components/ui/Badge";
import { listContainer, listItem, playerRelayout } from "@/lib/motion/Choreography";
import { fadeSwap } from "@/lib/motion/NamedMoves";
import { formatSubstitutionPair } from "@/lib/tournament/Substitutions";
import { useCEETournamentScope } from "./CEETournamentScope";

/** 展示整届单场替补累计小局数与赛后席位接替归属；空时不占位。 */
export function CEETournamentSubstitutionList({ title = "替补记录" }: { title?: string }) {
  const { view } = useCEETournamentScope();
  const reduced = useReducedMotion();
  const list = view.substitutions;
  if (!list?.length) return null;
  const finished = view.phase === "finished";
  return (
    <section aria-label={title} className="space-y-2.5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-sm font-semibold">{title}</h3>
        <p className="text-xs text-muted-foreground">
          {finished
            ? "同一替补在本席打完的小局严格超过一半即接替最终名次归属；历史对局与个人数据仍认实际参赛者。"
            : "整届结束时，同一替补在本席打完的小局严格超过一半才接替最终名次归属。"}
        </p>
      </div>
      <motion.ul
        variants={listContainer(list.length)}
        initial="initial"
        animate="animate"
        className="divide-y rounded-md border bg-card font-ui text-sm"
      >
        <AnimatePresence initial={false}>
          {list.map((entry) => {
            const statusKey = entry.tookOver ? "over" : finished ? "stay" : "pending";
            return (
              <motion.li
                key={`${entry.originalId}:${entry.memberId}`}
                layout={reduced ? false : "position"}
                variants={listItem}
                initial="initial"
                animate="animate"
                exit="exit"
                transition={playerRelayout}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2"
              >
                <span className="min-w-0 break-words font-serif font-semibold">
                  {formatSubstitutionPair(entry)}
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  已打 {entry.games} / {entry.totalGames} 局
                </span>
                <span className="ml-auto flex shrink-0 items-center">
                  <AnimatePresence initial={false} mode="wait">
                    <motion.span
                      key={statusKey}
                      variants={fadeSwap}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                      className="flex items-center"
                    >
                      {entry.tookOver ? (
                        <Badge variant="active" size="xs">
                          已接替席位
                        </Badge>
                      ) : finished ? (
                        <span className="text-xs text-muted-foreground">未过半 · 归属不变</span>
                      ) : (
                        <span className="text-xs text-muted-foreground">待终场结算</span>
                      )}
                    </motion.span>
                  </AnimatePresence>
                </span>
              </motion.li>
            );
          })}
        </AnimatePresence>
      </motion.ul>
    </section>
  );
}
